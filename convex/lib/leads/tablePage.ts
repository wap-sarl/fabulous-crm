import type { PaginationOptions } from 'convex/server';
import { type Infer, type ObjectType, v } from 'convex/values';
import type { QueryCtx } from '../../_generated/server';
import { normalizeSearchText } from './search';
import {
  type leadFilterArgs,
  loadAdvancedListMembers,
  loadFilterSubscriptionTypes,
  loadListMemberIdsForLeads,
  matchesLeadFilters,
} from './tableFilters';

export const sortFieldValidator = v.union(
  v.literal('recent'),
  v.literal('lastName'),
  v.literal('lifecycleStage'),
  v.literal('leadScore'),
);
export const sortDirectionValidator = v.union(v.literal('asc'), v.literal('desc'));

type LeadsPageArgs = ObjectType<typeof leadFilterArgs> & {
  paginationOpts: PaginationOptions;
  sortField?: Infer<typeof sortFieldValidator>;
  sortDirection?: Infer<typeof sortDirectionValidator>;
};

/** One page of the leads table, the filters applied: what the table lists and what its counts count, so that they agree. */
export async function filteredLeadsPage(ctx: QueryCtx, args: LeadsPageArgs) {
  const direction = args.sortDirection ?? 'desc';
  const sortField = args.sortField ?? 'recent';
  const searchTerm = args.search ? normalizeSearchText(args.search) : '';

  // Only a single-value selection can ride an index range: a multi-select needs a union of ranges, which one cursor cannot do.
  const singleStage = args.lifecycleStages?.length === 1 ? args.lifecycleStages[0] : undefined;
  const singleCompany = args.companyIds?.length === 1 ? args.companyIds[0] : undefined;

  const cursor = searchTerm
    ? ctx.db
        .query('leads')
        .withSearchIndex('by_searchText', (q) => q.search('searchText', searchTerm))
    : sortField === 'lastName'
      ? ctx.db.query('leads').withIndex('by_lastName').order(direction)
      : sortField === 'leadScore'
        ? ctx.db.query('leads').withIndex('by_leadScore').order(direction)
        : sortField === 'lifecycleStage'
          ? ctx.db.query('leads').withIndex('by_lifecycleStage').order(direction)
          : singleCompany !== undefined
            ? ctx.db
                .query('leads')
                .withIndex('by_company', (q) => q.eq('companyId', singleCompany))
                .order(direction)
            : singleStage !== undefined
              ? ctx.db
                  .query('leads')
                  .withIndex('by_lifecycleStage', (q) => q.eq('lifecycleStage', singleStage))
                  .order(direction)
              : ctx.db.query('leads').order(direction);

  const result = await cursor.paginate(args.paginationOpts);

  // Membership is resolved for the page's leads only, a full member set is unbounded; re-checking the indexed predicates is harmless.
  const pageIds = result.page.map((lead) => lead._id);
  const listMemberIds = await loadListMemberIdsForLeads(ctx, args.listIds, pageIds);
  const advancedListMembers = await loadAdvancedListMembers(ctx, args.advancedFilter, pageIds);
  const subscriptionTypes = await loadFilterSubscriptionTypes(ctx, args.advancedFilter);
  return {
    ...result,
    page: result.page.filter((lead) =>
      matchesLeadFilters(lead, {
        ...args,
        // The search index has already answered it, its own way.
        search: undefined,
        listMemberIds,
        advancedListMembers,
        subscriptionTypes,
      }),
    ),
  };
}
