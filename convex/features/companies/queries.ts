import type { Infer, ObjectType } from 'convex/values';
import type { QueryCtx } from '../../_generated/server';
import { auditLogValidator } from '../../_lib/validators/auditLogs';
import { type PaginationOptions, paginationResultValidator } from 'convex/server';
import { docOf } from '../../lib/shared/docs';
import { v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import type { Doc } from '../../_generated/dataModel';
import { employeeQuery } from '../../_lib/auth';
import { isNotDeleted } from '../../_lib/softDelete';
import {
  type CompanyStandardField,
  type FilterField,
  companyAdvancedFilterValidator,
} from '../../_lib/validators/filters';
import type { PropertyValue } from '../../_lib/validators/properties';
import { evalFilter } from '../../lib/filters/matching';
import {
  countLiveCompanies,
  countLiveCompaniesByOwner,
  countLiveLeadsByCompany,
} from '../../lib/companies/aggregates';
import { ownerNamespaces } from '../../lib/roles/visibility';
import { normalizeSearchText } from '../../lib/leads/search';
import { findCompanyByDomain } from '../../lib/companies/lookup';
import { companyDomainOfEmail } from '../../lib/companies/domains';

/** A list row: the company plus its live contact count (aggregate, O(log n)). */
async function withContactCount(
  ctx: Parameters<typeof countLiveLeadsByCompany>[0],
  company: Doc<'companies'>,
) {
  return { ...company, contactCount: await countLiveLeadsByCompany(ctx, company._id) };
}

export function getCompanyFieldValue(
  company: Doc<'companies'>,
  field: FilterField<CompanyStandardField>,
): PropertyValue | undefined {
  if (field.kind === 'custom') return company.customProperties?.[field.definitionId];
  switch (field.field) {
    case 'name':
      return company.name;
    case 'domain':
      return company.domain;
    case 'country':
      return company.country;
    case 'website':
      return company.website;
    case 'sector':
      return company.sector;
    case 'headcount':
      return company.headcount;
    case 'createdAt':
      return company._creationTime;
  }
}

const companyFilterArgs = {
  search: v.optional(v.string()),
  advancedFilter: v.optional(companyAdvancedFilterValidator),
};

/** One page of the companies table, the filters applied: what it lists and what its count counts. Rows are dropped per page, so a page may run short of the requested size. */
async function filteredCompaniesPage(
  ctx: QueryCtx,
  args: ObjectType<typeof companyFilterArgs> & { paginationOpts: PaginationOptions },
) {
  const term = args.search ? normalizeSearchText(args.search) : '';
  const cursor = term
    ? ctx.db
        .query('companies')
        .withSearchIndex('by_searchText', (q) => q.search('searchText', term))
    : ctx.db.query('companies').withIndex('by_name').order('asc');
  const result = await cursor.paginate(args.paginationOpts);
  const filter = args.advancedFilter;
  return {
    ...result,
    page: result.page.filter(
      (company) =>
        isNotDeleted(company) &&
        (!filter || evalFilter((field) => getCompanyFieldValue(company, field), filter)),
    ),
  };
}

export const listCompaniesPaginated = employeeQuery({
  args: { paginationOpts: paginationOptsValidator, ...companyFilterArgs },
  returns: paginationResultValidator(
    v.object({ ...docOf('companies').fields, contactCount: v.number() }),
  ),
  handler: async (ctx, args) => {
    const result = await filteredCompaniesPage(ctx, args);
    return {
      ...result,
      page: await Promise.all(result.page.map((company) => withContactCount(ctx, company))),
    };
  },
});

// Convex reads at most 1024 results of a search.
const COUNT_PAGE = 1000;

/** The companies a filter lists, counted: one tally per page. Without a filter, `countCompanies` knows without reading them. */
export const countCompaniesPaginated = employeeQuery({
  args: { paginationOpts: paginationOptsValidator, ...companyFilterArgs },
  returns: paginationResultValidator(
    v.object({
      total: v.number(),
      // What the page cost, for the caller to stop at its limit.
      scanned: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const numItems = Math.min(args.paginationOpts.numItems, COUNT_PAGE);
    const result = await filteredCompaniesPage(ctx, {
      ...args,
      paginationOpts: { ...args.paginationOpts, numItems },
    });
    return { ...result, page: [{ total: result.page.length, scanned: numItems }] };
  },
});

/** Live company count for the list header. */
export const countCompanies = employeeQuery({
  args: {},
  returns: v.object({
    total: v.number(),
    // False for a role that does not see every company: a co-owned one is counted under its primary owner only.
    exact: v.boolean(),
  }),
  handler: async (ctx) => {
    const namespaces = ownerNamespaces(ctx.visibility, 'companies');
    if (namespaces === 'all') return { total: await countLiveCompanies(ctx), exact: true };
    if (namespaces === 'none') return { total: 0, exact: true };
    let total = 0;
    for (const owner of namespaces) total += await countLiveCompaniesByOwner(ctx, owner);
    return { total, exact: false };
  },
});

/** Live companies as filter options (id + name), name order — feeds the « Entreprise » field. */
/** The names of the companies a filter already names, for its chips: one read per id, a deleted or unknown one left out. */
export const listCompanyOptions = employeeQuery({
  args: { ids: v.array(v.id('companies')) },
  returns: v.array(v.object({ _id: v.id('companies'), name: v.string() })),
  handler: async (ctx, args) => {
    const options = [];
    for (const id of new Set(args.ids)) {
      const company = await ctx.db.get(id);
      if (company && isNotDeleted(company)) options.push({ _id: company._id, name: company.name });
    }
    return options;
  },
});

/** Feeds the lead form picker: at most 10 live companies, the first by name when the term is empty. */
export const searchCompanies = employeeQuery({
  args: { search: v.optional(v.string()) },
  returns: v.array(
    v.object({ _id: v.id('companies'), name: v.string(), domain: v.union(v.string(), v.null()) }),
  ),
  handler: async (ctx, args) => {
    const term = args.search ? normalizeSearchText(args.search) : '';
    const rows = term
      ? await ctx.db
          .query('companies')
          .withSearchIndex('by_searchText', (q) => q.search('searchText', term))
          .take(20)
      : await ctx.db.query('companies').withIndex('by_name').order('asc').take(20);
    return rows
      .filter(isNotDeleted)
      .slice(0, 10)
      .map((c) => ({ _id: c._id, name: c.name, domain: c.domain ?? null }));
  },
});

export const findCompanyByEmailDomain = employeeQuery({
  args: { email: v.string() },
  returns: v.union(
    v.object({ _id: v.id('companies'), name: v.string(), domain: v.string() }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const domain = companyDomainOfEmail(args.email);
    if (!domain) return null;
    const company = await findCompanyByDomain(ctx, domain);
    return company ? { _id: company._id, name: company.name, domain } : null;
  },
});

export const getCompany = employeeQuery({
  args: { companyId: v.id('companies') },
  returns: v.union(
    v.object({
      ...docOf('companies').fields,
      ownerNames: v.array(v.string()),
      contactCount: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company || !isNotDeleted(company)) return null;
    const ownerNames: string[] = [];
    for (const id of company.ownerIds) {
      const owner = await ctx.db.get(id);
      if (owner) ownerNames.push(`${owner.firstName} ${owner.lastName}`);
    }
    return { ...(await withContactCount(ctx, company)), ownerNames };
  },
});

/** The company page's activity is its audit trail, most recent first. */
const companyActivityRow = v.object({
  _id: v.id('auditLogs'),
  action: auditLogValidator.fields.action,
  timestamp: v.number(),
  userName: v.union(v.string(), v.null()),
  // What an audit row carries is free by the schema.
  metadata: v.any(),
});

export const listCompanyActivity = employeeQuery({
  args: { companyId: v.id('companies') },
  returns: v.array(companyActivityRow),
  handler: async (ctx, args) => {
    const logs = await ctx.db
      .query('auditLogs')
      .withIndex('by_entity', (q) => q.eq('entityType', 'company').eq('entityId', args.companyId))
      .order('desc')
      .take(50);
    const names = new Map<string, string | null>();
    const actorName = async (log: (typeof logs)[number]): Promise<string | null> => {
      const id = log.apiKeyId ?? log.userId;
      if (!id) return null;
      if (!names.has(id)) {
        if (log.apiKeyId) {
          const key = await ctx.db.get(log.apiKeyId);
          names.set(id, key ? `API · ${key.name}` : 'API');
        } else if (log.userId) {
          const user = await ctx.db.get(log.userId);
          names.set(id, user ? `${user.firstName} ${user.lastName}` : null);
        }
      }
      return names.get(id) ?? null;
    };
    const out: Infer<typeof companyActivityRow>[] = [];
    for (const log of logs) {
      out.push({
        _id: log._id,
        action: log.action,
        timestamp: log.timestamp,
        userName: await actorName(log),
        metadata: log.metadata ?? null,
      });
    }
    return out;
  },
});
