import type { FunctionArgs } from 'convex/server';
import { useAuthQuery } from '@crm/widgets';
import { api } from '@crm/lib/backend';
import { SEARCH_LIMIT, isUnfiltered, useTotals } from '../../../lib/hooks/useTotals';

type CompanyFilterArgs = Omit<
  FunctionArgs<typeof api.features.companies.queries.countCompaniesPaginated>,
  'paginationOpts'
>;

/** The companies a filter lists: the counter answers without a filter, the companies are counted with one, or for a role the counter is not exact for. */
export function useCompanyCount(
  filters: CompanyFilterArgs,
): { total: number; capped: boolean } | undefined {
  const unfiltered = isUnfiltered(filters);
  const counter = useAuthQuery(
    api.features.companies.queries.countCompanies,
    unfiltered ? {} : 'skip',
  );
  const counted = useTotals(
    api.features.companies.queries.countCompaniesPaginated,
    unfiltered && counter?.exact !== false ? 'skip' : filters,
    filters.search ? SEARCH_LIMIT : undefined,
  );
  if (!unfiltered) return counted;
  if (counter?.exact) return { total: counter.total, capped: false };
  // Past the limit the counter says more: it only misses co-owned companies.
  return counter && counted?.capped ? { total: counter.total, capped: true } : counted;
}
