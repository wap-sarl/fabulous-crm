import type { PaginationOptions } from 'convex/server';
import { v } from 'convex/values';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { dealStatusValidator } from '../../_lib/validators/deals';
import {
  type DealAdvancedFilter,
  type DealStandardField,
  type FilterField,
  dealAdvancedFilterValidator,
} from '../../_lib/validators/filters';
import type { PropertyValue } from '../../_lib/validators/properties';
import { evalFilter } from '../filters/matching';
import { normalizeSearchText } from '../leads/search';
import { isNotDeleted } from '../shared/db';

export const dealFilterArgs = {
  pipelineId: v.optional(v.id('pipelines')),
  stageKeys: v.optional(v.array(v.string())),
  statuses: v.optional(v.array(dealStatusValidator)),
  ownerIds: v.optional(v.array(v.id('users'))),
  leadIds: v.optional(v.array(v.id('leads'))),
  search: v.optional(v.string()),
  advancedFilter: v.optional(dealAdvancedFilterValidator),
} as const;

type DealFilters = {
  pipelineId?: Id<'pipelines'>;
  stageKeys?: string[];
  statuses?: Doc<'deals'>['status'][];
  ownerIds?: Id<'users'>[];
  leadIds?: Id<'leads'>[];
  search?: string;
  advancedFilter?: DealAdvancedFilter;
};

/** The deal binding of the shared advanced-filter evaluator (lib/filters/matching.ts). */
export function getDealFieldValue(
  deal: Doc<'deals'>,
  field: FilterField<DealStandardField>,
): PropertyValue | undefined {
  if (field.kind === 'custom') return deal.customProperties?.[field.definitionId];
  switch (field.field) {
    case 'title':
      return deal.title;
    case 'amount':
      return deal.amount;
    case 'currency':
      return deal.currency;
    case 'status':
      return deal.status;
    case 'stageKey':
      return deal.stageKey;
    case 'stageTags':
      return deal.stageTags ?? [];
    case 'ownerIds':
      return deal.ownerIds;
    case 'expectedCloseDate':
      return deal.expectedCloseDate;
    case 'createdAt':
      return deal._creationTime;
  }
}

function matchesDealFilters(deal: Doc<'deals'>, f: DealFilters): boolean {
  if (!isNotDeleted(deal)) return false;
  if (f.pipelineId && deal.pipelineId !== f.pipelineId) return false;
  if (f.stageKeys?.length && !f.stageKeys.includes(deal.stageKey)) return false;
  if (f.statuses?.length && !f.statuses.includes(deal.status)) return false;
  if (f.ownerIds?.length && !deal.ownerIds.some((id) => f.ownerIds?.includes(id))) return false;
  if (f.leadIds?.length && (!deal.leadId || !f.leadIds.includes(deal.leadId))) return false;
  const search = f.search ? normalizeSearchText(f.search) : '';
  if (search && !normalizeSearchText(deal.title).includes(search)) return false;
  if (f.advancedFilter && !evalFilter((field) => getDealFieldValue(deal, field), f.advancedFilter))
    return false;
  return true;
}

/** One page of the deals a filter matches: what the list shows and what its count counts. */
export async function filteredDealsPage(
  ctx: QueryCtx,
  args: DealFilters & { paginationOpts: PaginationOptions },
) {
  const one = <T>(list: T[] | undefined) => (list?.length === 1 ? list[0] : undefined);
  const lead = one(args.leadIds);
  const stage = one(args.stageKeys);
  const status = one(args.statuses);
  const pipelineId = args.pipelineId;
  const base = ctx.db.query('deals');
  const cursor =
    lead !== undefined
      ? base.withIndex('by_lead', (q) => q.eq('leadId', lead))
      : pipelineId !== undefined && stage !== undefined
        ? base.withIndex('by_pipeline_stage', (q) =>
            q.eq('pipelineId', pipelineId).eq('stageKey', stage),
          )
        : pipelineId !== undefined && status !== undefined
          ? base.withIndex('by_pipeline_status', (q) =>
              q.eq('pipelineId', pipelineId).eq('status', status),
            )
          : pipelineId !== undefined
            ? base.withIndex('by_pipeline_stage', (q) => q.eq('pipelineId', pipelineId))
            : base;
  const result = await cursor.order('desc').paginate(args.paginationOpts);
  return { ...result, page: result.page.filter((d) => matchesDealFilters(d, args)) };
}
