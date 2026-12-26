import type { PaginationOptions } from 'convex/server';
import { type Infer, type ObjectType, v } from 'convex/values';
import type { QueryCtx } from '../../_generated/server';
import { advancedFilterListIds } from '../../_lib/validators/filters';
import { leadSearch } from './search';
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

/** Bound the point reads for list memberships, including when many lists are combined. */
export function leadPageSize(args: LeadsPageArgs) {
  const lists = (args.listIds?.length ?? 0) + advancedFilterListIds(args.advancedFilter).length;
  const budget = args.search ? 1000 : 2000;
  return Math.min(
    args.paginationOpts.numItems,
    Math.max(1, Math.floor(budget / Math.max(1, lists))),
  );
}

function tableCursor(ctx: QueryCtx, args: LeadsPageArgs) {
  const direction = args.sortDirection ?? 'desc';
  const sortField = args.sortField ?? 'recent';
  // Only a single-value selection can ride an index range: a multi-select needs a union of ranges, which one cursor cannot do.
  const singleStage = args.lifecycleStages?.length === 1 ? args.lifecycleStages[0] : undefined;
  const singleCompany = args.companyIds?.length === 1 ? args.companyIds[0] : undefined;

  const leads = ctx.db.query('leads');
  if (sortField === 'lastName') return leads.withIndex('by_lastName').order(direction);
  if (sortField === 'leadScore') return leads.withIndex('by_leadScore').order(direction);
  if (sortField === 'lifecycleStage') return leads.withIndex('by_lifecycleStage').order(direction);
  if (singleCompany !== undefined) {
    return leads.withIndex('by_company', (q) => q.eq('companyId', singleCompany)).order(direction);
  }
  if (singleStage !== undefined) {
    return leads
      .withIndex('by_lifecycleStage', (q) => q.eq('lifecycleStage', singleStage))
      .order(direction);
  }
  return leads.order(direction);
}

/** One selection for the table, its totals, the campaign preview and preparation.
 * A campaign walks every lead in creation order and applies the search itself:
 * the search index stops at 1,024 candidates, and its relevance order moves
 * between the transactions of a preparation. */
export async function filteredLeadsPage(
  ctx: QueryCtx,
  args: LeadsPageArgs,
  order: 'table' | 'audience' = 'table',
) {
  const search = leadSearch(args.search);

  // A non-empty query made solely of separators must never select an entire audience.
  if (search.empty) {
    return { page: [], isDone: true, continueCursor: '' };
  }

  const cursor =
    order === 'audience'
      ? ctx.db.query('leads')
      : search.term
        ? ctx.db
            .query('leads')
            .withSearchIndex('by_searchText', (q) => q.search('searchText', search.term))
        : tableCursor(ctx, args);

  const result = await cursor.paginate({ ...args.paginationOpts, numItems: leadPageSize(args) });
  const candidates = result.page.filter(search.matches);

  // Membership is resolved for the page's leads only, a full member set is unbounded; re-checking the indexed predicates is harmless.
  const pageIds = candidates.map((lead) => lead._id);
  const listMemberIds = await loadListMemberIdsForLeads(ctx, args.listIds, pageIds);
  const advancedListMembers = await loadAdvancedListMembers(ctx, args.advancedFilter, pageIds);
  const subscriptionTypes = await loadFilterSubscriptionTypes(ctx, args.advancedFilter);
  const filters = { ...args, listMemberIds, advancedListMembers, subscriptionTypes };
  return { ...result, page: candidates.filter((lead) => matchesLeadFilters(lead, filters)) };
}
