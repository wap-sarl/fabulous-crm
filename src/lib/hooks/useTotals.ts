import { useEffect, useMemo } from 'react';
import type { PaginatedQueryArgs, PaginatedQueryItem, PaginatedQueryReference } from 'convex/react';
import { useAuthPaginatedQuery } from '@crm/widgets';
import { addUp, type Tally } from '../tally';

// The server takes less when its query needs it.
const COUNT_PAGE = 2000;

/** Rows read for one count, at most: a filter costs the same on ten thousand records as on a million. */
const COUNT_LIMIT = 10_000;
/** The limit where a search index answers: Convex reads at most 1024 results of one. */
export const SEARCH_LIMIT = 1000;

/** The totals of a filtered list, live: a `count…Paginated` query runs the list's own selection and gives one tally per page, added up here. `undefined` until counted; `capped` when the limit was reached first, so there may be more. An unfiltered list has its counter instead (the aggregates). */
export function useTotals<Q extends PaginatedQueryReference>(
  query: Q,
  args: PaginatedQueryArgs<Q> | 'skip',
  limit = COUNT_LIMIT,
): (PaginatedQueryItem<Q> & { capped: boolean }) | undefined {
  const { results, status, loadMore } = useAuthPaginatedQuery(query, args, {
    initialNumItems: COUNT_PAGE,
  });
  const sum = useMemo(() => addUp(results as Tally[]), [results]);
  const capped = status === 'CanLoadMore' && Number(sum?.scanned ?? 0) >= limit;

  useEffect(() => {
    if (status === 'CanLoadMore' && !capped) loadMore(COUNT_PAGE);
  }, [status, capped, loadMore]);

  return useMemo(
    () =>
      sum && (status === 'Exhausted' || capped)
        ? { ...(sum as PaginatedQueryItem<Q>), capped }
        : undefined,
    [sum, status, capped],
  );
}

/** Whether a filter leaves everything in. */
export const isUnfiltered = (args: object): boolean =>
  Object.values(args).every((value) => value === undefined);

/** A total as text: « … » while it is counted, « 1000+ » when there may be more. */
export const totalText = (totals: { total: number; capped: boolean } | undefined): string =>
  totals ? `${totals.total}${totals.capped ? '+' : ''}` : '…';
