import type { FunctionArgs } from 'convex/server';
import { useAuthQuery } from '@crm/widgets';
import { api } from '@crm/lib/backend';
import { isUnfiltered, useTotals } from '../../../lib/hooks/useTotals';

type DealFilterArgs = Omit<
  FunctionArgs<typeof api.features.deals.queries.countDealsPaginated>,
  'paginationOpts'
>;
type Totals = { count: number; amount: number };
type DealTotals = {
  total: number;
  byStage: Record<string, Totals>;
  byStatus: Record<string, Totals>;
  capped: boolean;
};

/** The deals a filter lists, by stage and by status: the counters answer for a whole pipeline, the deals are counted with a filter, or for a role the counters are not exact for. */
export function useDealTotals(filters: DealFilterArgs | 'skip'): DealTotals | undefined {
  const { pipelineId, ...rest } = filters === 'skip' ? {} : filters;
  const wholePipeline = pipelineId !== undefined && isUnfiltered(rest);
  const stats = useAuthQuery(
    api.features.deals.queries.getPipelineStats,
    wholePipeline ? { pipelineId } : 'skip',
  );
  // `null`: a pipeline gone, or a role without deals; the deals then say zero.
  const byCounter = wholePipeline && (stats === undefined || stats?.exact === true);
  const counted = useTotals(
    api.features.deals.queries.countDealsPaginated,
    byCounter ? 'skip' : filters,
  );
  if (!wholePipeline || stats === null) return counted;
  if (!stats) return undefined;
  if (!stats.exact && !counted?.capped) return counted;
  // Past the limit the counters say more: they only miss co-owned deals.
  const { open, won, lost } = stats;
  return {
    total: open.count + won.count + lost.count,
    byStage: Object.fromEntries(
      stats.stages.map(({ key, count, amount }) => [key, { count, amount }]),
    ),
    byStatus: { open, won, lost },
    capped: !stats.exact,
  };
}
