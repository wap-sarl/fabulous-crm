import { paginationOptsValidator } from 'convex/server';
import { type Validator, v } from 'convex/values';
import { stream } from 'convex-helpers/server/stream';
import type { Doc } from '../../../_generated/dataModel';
import { internalQuery, type QueryCtx } from '../../../_generated/server';
import {
  companyAdvancedFilterValidator,
  dealAdvancedFilterValidator,
  leadAdvancedFilterValidator,
} from '../../../_lib/validators/filters';
import type { PropertyEntityType } from '../../../_lib/validators/properties';
import {
  publicCompanyValidator,
  publicContactValidator,
  publicDealValidator,
  toPublicCompany,
  toPublicContact,
  toPublicDeal,
} from '../../../lib/api/dtos';
import { apiError } from '../../../lib/api/errors';
import { evalFilter } from '../../../lib/filters/matching';
import { evalAdvancedFilter } from '../../../lib/leads/matching';
import { normalizeSearchText } from '../../../lib/leads/search';
import { isNotDeleted } from '../../../lib/shared/db';
import schema from '../../../schema';
import { getCompanyFieldValue } from '../../companies/queries';
import { getDealFieldValue } from '../../../lib/deals/listPage';
import { page } from '../internal';

// Search (POST /<entity>/search): the advanced-filter engine of the CRM lists, on the public DTOs.

const searchArgs = {
  query: v.optional(v.string()),
  customIds: v.array(v.string()),
  paginationOpts: paginationOptsValidator,
};

/** A filter naming an unknown or deleted definition of another entity would silently match nothing: refuse it. */
async function assertKnownProperties(
  ctx: QueryCtx,
  entityType: PropertyEntityType,
  ids: string[],
): Promise<void> {
  for (const id of ids) {
    const definitionId = ctx.db.normalizeId('propertyDefinitions', id);
    const def = definitionId ? await ctx.db.get(definitionId) : null;
    if (!def || !isNotDeleted(def) || def.entityType !== entityType) {
      throw apiError(400, 'unknown_property', `Unknown property: ${id}.`, { propertyName: id });
    }
  }
}

// ponytail: the filter runs in memory, so a very selective one reads up to SEARCH_MAX_ROWS_READ rows a call and may answer an empty page with a cursor; index-backed predicates when that hurts.
const SEARCH_MAX_ROWS_READ = 2000;
// Below Convex's per-query read limit, so wide records end a page early instead of failing it.
const SEARCH_MAX_BYTES_READ = 4_000_000;

const searchPageValidator = <V extends Validator<unknown, 'required', string>>(item: V) =>
  v.object({ data: v.array(item), nextCursor: v.union(v.string(), v.null()) });

export const searchContacts = internalQuery({
  args: { ...searchArgs, filter: v.optional(leadAdvancedFilterValidator) },
  returns: searchPageValidator(publicContactValidator),
  handler: async (ctx, args) => {
    await assertKnownProperties(ctx, 'lead', args.customIds);
    const filter = args.filter;
    const matches = (lead: Doc<'leads'>) =>
      isNotDeleted(lead) && (!filter || evalAdvancedFilter(lead, filter));
    const term = args.query ? normalizeSearchText(args.query) : '';
    const result = term
      ? await ctx.db
          .query('leads')
          .withSearchIndex('by_searchText', (q) => q.search('searchText', term))
          .paginate(args.paginationOpts)
      : await stream(ctx.db, schema)
          .query('leads')
          .order('desc')
          .filterWith(async (lead) => matches(lead))
          .paginate({
            ...args.paginationOpts,
            maximumRowsRead: SEARCH_MAX_ROWS_READ,
            maximumBytesRead: SEARCH_MAX_BYTES_READ,
          });
    return page({ ...result, page: result.page.filter(matches) }, toPublicContact);
  },
});

export const searchCompanies = internalQuery({
  args: { ...searchArgs, filter: v.optional(companyAdvancedFilterValidator) },
  returns: searchPageValidator(publicCompanyValidator),
  handler: async (ctx, args) => {
    await assertKnownProperties(ctx, 'company', args.customIds);
    const filter = args.filter;
    const matches = (company: Doc<'companies'>) =>
      isNotDeleted(company) &&
      (!filter || evalFilter((field) => getCompanyFieldValue(company, field), filter));
    const term = args.query ? normalizeSearchText(args.query) : '';
    const result = term
      ? await ctx.db
          .query('companies')
          .withSearchIndex('by_searchText', (q) => q.search('searchText', term))
          .paginate(args.paginationOpts)
      : await stream(ctx.db, schema)
          .query('companies')
          .order('desc')
          .filterWith(async (company) => matches(company))
          .paginate({
            ...args.paginationOpts,
            maximumRowsRead: SEARCH_MAX_ROWS_READ,
            maximumBytesRead: SEARCH_MAX_BYTES_READ,
          });
    return page({ ...result, page: result.page.filter(matches) }, toPublicCompany);
  },
});

export const searchDeals = internalQuery({
  args: { ...searchArgs, filter: v.optional(dealAdvancedFilterValidator) },
  returns: searchPageValidator(publicDealValidator),
  handler: async (ctx, args) => {
    await assertKnownProperties(ctx, 'deal', args.customIds);
    const filter = args.filter;
    // Deals have no search index: the query is a substring of the title, as in the deals table.
    const term = args.query ? normalizeSearchText(args.query) : '';
    const matches = (deal: Doc<'deals'>) =>
      isNotDeleted(deal) &&
      (!term || normalizeSearchText(deal.title).includes(term)) &&
      (!filter || evalFilter((field) => getDealFieldValue(deal, field), filter));
    const result = await stream(ctx.db, schema)
      .query('deals')
      .order('desc')
      .filterWith(async (deal) => matches(deal))
      .paginate({
        ...args.paginationOpts,
        maximumRowsRead: SEARCH_MAX_ROWS_READ,
        maximumBytesRead: SEARCH_MAX_BYTES_READ,
      });
    return page(result, toPublicDeal);
  },
});
