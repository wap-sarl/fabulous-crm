import type { FunctionArgs } from 'convex/server';
import { useAuthQuery } from '@crm/widgets';
import { api } from '@crm/lib/backend';
import { SEARCH_LIMIT, isUnfiltered, useTotals } from '../../../lib/hooks/useTotals';

type LeadFilterArgs = Omit<
  FunctionArgs<typeof api.features.leads.queries.countLeadsPaginated>,
  'paginationOpts'
>;
type LeadCounts = { total: number; byStage: Record<string, number>; capped: boolean };

/** The leads a filter lists, in all and in each stage: the counter answers without a filter, the leads are counted with one, or for a role the counter is not exact for. */
export function useLeadCounts(filters: LeadFilterArgs): LeadCounts | undefined {
  const unfiltered = isUnfiltered(filters);
  const counter = useAuthQuery(
    api.features.leads.queries.countLeadsByLifecycleStage,
    unfiltered ? {} : 'skip',
  );
  const counted = useTotals(
    api.features.leads.queries.countLeadsPaginated,
    unfiltered && counter?.exact !== false ? 'skip' : filters,
    filters.search ? SEARCH_LIMIT : undefined,
  );
  if (!unfiltered) return counted;
  if (counter?.exact) return { ...counter, capped: false };
  // Past the limit the counter says more: it only misses co-owned leads.
  return counter && counted?.capped ? { ...counter, capped: true } : counted;
}
