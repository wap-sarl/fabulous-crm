import { paginationResultValidator } from 'convex/server';
import { docOf } from '../../lib/shared/docs';
import { lifecycleChangeSourceValidator } from '../../_lib/validators/lifecycle';
import { v } from 'convex/values';
import { pageSizeWithExclusions, sentByExcluded } from '../../lib/campaigns/sample';
import { paginationOptsValidator } from 'convex/server';
import { countLiveLeadsByLifecycleStage, countLiveLeadsByOwner } from '../../lib/leads/aggregates';
import { loadLifecycleConfig } from '../../lib/leads/lifecycle';
import { ownerNamespaces } from '../../lib/roles/visibility';
import { employeeQuery } from '../../_lib/auth';
import { advancedFilterListIds } from '../../_lib/validators/filters';
import type { QueryCtx } from '../../_generated/server';
import type { Doc } from '../../_generated/dataModel';
import { isNotDeleted } from '../../_lib/softDelete';
import {
  filteredLeadsPage,
  sortDirectionValidator,
  sortFieldValidator,
} from '../../lib/leads/tablePage';
import { normalizeSearchText } from '../../lib/leads/search';
import {
  leadFilterArgs,
  loadAdvancedListMembers,
  loadListMemberIdsForLeads,
  matchesLeadFilters,
  loadFilterSubscriptionTypes,
} from '../../lib/leads/tableFilters';

/** Each company of the page is read once, and all of them together. */
async function withCompanyNames(ctx: QueryCtx, page: Doc<'leads'>[]) {
  const companyIds = [...new Set(page.flatMap((lead) => (lead.companyId ? [lead.companyId] : [])))];
  const companies = await Promise.all(companyIds.map((id) => ctx.db.get(id)));
  const names = new Map(
    companyIds.map((id, i) => {
      const company = companies[i];
      return [id, company && isNotDeleted(company) ? company.name : null];
    }),
  );
  return page.map((lead) => ({
    ...lead,
    companyName: lead.companyId ? (names.get(lead.companyId) ?? null) : null,
  }));
}

export const listLeadsPaginated = employeeQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    sortField: v.optional(sortFieldValidator),
    sortDirection: v.optional(sortDirectionValidator),
    ...leadFilterArgs,
  },
  returns: paginationResultValidator(
    v.object({ ...docOf('leads').fields, companyName: v.union(v.string(), v.null()) }),
  ),
  handler: async (ctx, args) => {
    const result = await filteredLeadsPage(ctx, args);
    return { ...result, page: await withCompanyNames(ctx, result.page) };
  },
});

const COUNT_PAGE = 2000;
// Convex reads at most 1024 results of a search.
const COUNT_SEARCH_PAGE = 1000;

/** The leads a filter lists, counted by stage by the table's own selection: one tally per page. Without a filter, `countLeadsByLifecycleStage` knows without reading them. */
export const countLeadsPaginated = employeeQuery({
  args: { paginationOpts: paginationOptsValidator, ...leadFilterArgs },
  returns: paginationResultValidator(
    v.object({
      byStage: v.record(v.string(), v.number()),
      total: v.number(),
      // What the page cost, for the caller to stop at its limit.
      scanned: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    // Each list a filter names is a lookup per lead, and Convex allows 4096 reads a call.
    const lists = (args.listIds?.length ?? 0) + advancedFilterListIds(args.advancedFilter).length;
    const most = args.search ? COUNT_SEARCH_PAGE : COUNT_PAGE;
    const numItems = Math.min(
      args.paginationOpts.numItems,
      Math.max(1, Math.floor(most / Math.max(1, lists))),
    );
    const result = await filteredLeadsPage(ctx, {
      ...args,
      paginationOpts: { ...args.paginationOpts, numItems },
    });
    const byStage: Record<string, number> = {};
    for (const { lifecycleStage } of result.page) {
      if (lifecycleStage) byStage[lifecycleStage] = (byStage[lifecycleStage] ?? 0) + 1;
    }
    return { ...result, page: [{ byStage, total: result.page.length, scanned: numItems }] };
  },
});

export const searchLeads = employeeQuery({
  args: { search: v.optional(v.string()) },
  returns: v.array(
    v.object({
      _id: v.id('leads'),
      name: v.string(),
      email: v.union(v.string(), v.null()),
      companyId: v.union(v.id('companies'), v.null()),
      companyName: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const term = args.search ? normalizeSearchText(args.search) : '';
    const rows = term
      ? await ctx.db
          .query('leads')
          .withSearchIndex('by_searchText', (q) => q.search('searchText', term))
          .take(20)
      : await ctx.db.query('leads').order('desc').take(20);
    const leads = rows.filter(isNotDeleted).slice(0, 10);
    const companyNames = new Map<string, string | null>();
    const out = [];
    for (const l of leads) {
      let companyName: string | null = null;
      if (l.companyId) {
        if (!companyNames.has(l.companyId)) {
          const company = await ctx.db.get(l.companyId);
          companyNames.set(l.companyId, company && isNotDeleted(company) ? company.name : null);
        }
        companyName = companyNames.get(l.companyId) ?? null;
      }
      out.push({
        _id: l._id,
        name: `${l.firstName} ${l.lastName}`,
        email: l.email ?? null,
        companyId: l.companyId ?? null,
        companyName,
      });
    }
    return out;
  },
});

export const getLead = employeeQuery({
  args: { leadId: v.id('leads') },
  returns: v.union(docOf('leads'), v.null()),
  handler: async (ctx, args) => {
    const lead = await ctx.db.get(args.leadId);
    if (!lead || !isNotDeleted(lead)) return null;
    return lead;
  },
});

/** The lead detail page payload; its history lives in `features/timeline/queries.listLeadTimeline`. */
export const getLeadDetail = employeeQuery({
  args: { leadId: v.id('leads') },
  returns: v.union(
    v.object({
      lead: docOf('leads'),
      ownerNames: v.array(v.string()),
      company: v.union(
        v.object({
          _id: v.id('companies'),
          name: v.string(),
          domain: v.union(v.string(), v.null()),
        }),
        v.null(),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const lead = await ctx.db.get(args.leadId);
    if (!lead || !isNotDeleted(lead)) return null;

    const ownerNames: string[] = [];
    for (const id of lead.ownerIds) {
      const owner = await ctx.db.get(id);
      if (owner) ownerNames.push(`${owner.firstName} ${owner.lastName}`);
    }
    const companyDoc = lead.companyId ? await ctx.db.get(lead.companyId) : null;
    const company =
      companyDoc && isNotDeleted(companyDoc)
        ? { _id: companyDoc._id, name: companyDoc.name, domain: companyDoc.domain ?? null }
        : null;

    return {
      lead,
      ownerNames,
      company,
    };
  },
});

/** Pinned notes first, then the most recent. */
export const listLeadNotes = employeeQuery({
  args: { leadId: v.id('leads') },
  returns: v.array(
    v.object({
      _id: v.id('leadNotes'),
      content: v.string(),
      isPinned: v.boolean(),
      authorName: v.union(v.string(), v.null()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const notes = (
      await ctx.db
        .query('leadNotes')
        .withIndex('by_lead', (q) => q.eq('leadId', args.leadId))
        .collect()
    ).filter(isNotDeleted);

    // Resolve author names once per unique author.
    const authorNames = new Map<string, string | null>();
    for (const note of notes) {
      if (note.createdBy && !authorNames.has(note.createdBy)) {
        const author = await ctx.db.get(note.createdBy);
        authorNames.set(note.createdBy, author ? `${author.firstName} ${author.lastName}` : null);
      }
    }

    return notes
      .map((note) => ({
        _id: note._id,
        content: note.content,
        isPinned: note.isPinned,
        authorName: note.createdBy ? (authorNames.get(note.createdBy) ?? null) : null,
        createdAt: note._creationTime,
        updatedAt: note.updatedAt,
      }))
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return b.createdAt - a.createdAt;
      });
  },
});

export const countLeadsByLifecycleStage = employeeQuery({
  args: {},
  returns: v.object({
    byStage: v.record(v.string(), v.number()),
    unset: v.number(),
    total: v.number(),
    // False for a role that does not see every lead: a co-owned one is counted under its primary owner only.
    exact: v.boolean(),
  }),
  handler: async (ctx) => {
    const config = await loadLifecycleConfig(ctx);
    const byStage: Record<string, number> = {};
    let unset = 0;
    const namespaces = ownerNamespaces(ctx.visibility, 'leads');
    if (namespaces === 'all') {
      for (const stage of config.stages) {
        byStage[stage.key] = await countLiveLeadsByLifecycleStage(ctx, stage.key);
      }
      unset = await countLiveLeadsByLifecycleStage(ctx, null);
    } else if (namespaces === 'none') {
      for (const stage of config.stages) byStage[stage.key] = 0;
    } else {
      for (const stage of config.stages) {
        let n = 0;
        for (const owner of namespaces) n += await countLiveLeadsByOwner(ctx, owner, stage.key);
        byStage[stage.key] = n;
      }
      for (const owner of namespaces) unset += await countLiveLeadsByOwner(ctx, owner, '');
    }
    const total = Object.values(byStage).reduce((a, b) => a + b, 0) + unset;
    return { byStage, unset, total, exact: namespaces === 'all' || namespaces === 'none' };
  },
});

export const listLifecycleHistory = employeeQuery({
  args: { leadId: v.id('leads') },
  returns: v.array(
    v.object({
      _id: v.id('lifecycleStageHistory'),
      from: v.union(v.string(), v.null()),
      to: v.string(),
      source: lifecycleChangeSourceValidator,
      changedAt: v.number(),
      changedByName: v.union(v.string(), v.null()),
      workflowId: v.union(v.id('workflows'), v.null()),
      workflowName: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query('lifecycleStageHistory')
      .withIndex('by_lead', (q) => q.eq('leadId', args.leadId))
      .collect();

    const userNames = new Map<string, string | null>();
    const workflowNames = new Map<string, string | null>();
    for (const row of rows) {
      if (row.changedBy && !userNames.has(row.changedBy)) {
        const user = await ctx.db.get(row.changedBy);
        userNames.set(row.changedBy, user ? `${user.firstName} ${user.lastName}` : null);
      }
      if (row.workflowId && !workflowNames.has(row.workflowId)) {
        const workflow = await ctx.db.get(row.workflowId);
        workflowNames.set(row.workflowId, workflow?.name ?? null);
      }
    }

    return rows.map((row) => ({
      _id: row._id,
      from: row.from ?? null,
      to: row.to,
      source: row.source,
      changedAt: row._creationTime,
      changedByName: row.changedBy ? (userNames.get(row.changedBy) ?? null) : null,
      workflowId: row.workflowId ?? null,
      workflowName: row.workflowId ? (workflowNames.get(row.workflowId) ?? null) : null,
    }));
  },
});

const MATCHING_PAGE = 500;

/** One page of the leads matching a filter, and what it counts; the caller follows `cursor` until it is null, so that no call reads the whole table and none is rerun at every write of a lead. */
export const matchingLeadsPage = employeeQuery({
  args: {
    ...leadFilterArgs,
    cursor: v.union(v.string(), v.null()),
    // Contacts with a send in these campaigns are no match: the count of a campaign that excludes them.
    excludeCampaignIds: v.optional(v.array(v.id('campaigns'))),
  },
  returns: v.object({
    leadIds: v.array(v.id('leads')),
    withEmail: v.number(),
    withPhone: v.number(),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { cursor, excludeCampaignIds, ...filters }) => {
    const page = await ctx.db.query('leads').paginate({
      cursor,
      numItems: pageSizeWithExclusions(MATCHING_PAGE, excludeCampaignIds?.length ?? 0),
    });
    const pageIds = page.page.map((lead) => lead._id);
    const listMemberIds = await loadListMemberIdsForLeads(ctx, filters.listIds, pageIds);
    const advancedListMembers = await loadAdvancedListMembers(ctx, filters.advancedFilter, pageIds);
    const subscriptionTypes = await loadFilterSubscriptionTypes(ctx, filters.advancedFilter);
    const matching = [];
    for (const lead of page.page) {
      const matches = matchesLeadFilters(lead, {
        ...filters,
        listMemberIds,
        advancedListMembers,
        subscriptionTypes,
      });
      if (!matches) continue;
      if (excludeCampaignIds?.length && (await sentByExcluded(ctx, lead._id, excludeCampaignIds))) {
        continue;
      }
      matching.push(lead);
    }
    return {
      leadIds: matching.map((lead) => lead._id),
      withEmail: matching.filter((lead) => !!lead.email).length,
      withPhone: matching.filter((lead) => !!lead.phone).length,
      cursor: page.isDone ? null : page.continueCursor,
    };
  },
});
