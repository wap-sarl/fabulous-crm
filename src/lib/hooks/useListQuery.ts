import { useCallback, useEffect, useState } from 'react';
import type { PaginatedQueryArgs, PaginatedQueryReference } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { useAuthPaginatedQuery } from '@crm/widgets/convex-auth';
import { AUTO_FETCH_LIMIT, LIST_PAGE_SIZE, listWindow } from '../listPagination';

/** Reset in the same render as the cursor, including when returning to an earlier filter. */
function useListWindow<T>(key: string, matches: T[], exhausted: boolean, fetching = false) {
  const [page, setPage] = useState({ key, limit: LIST_PAGE_SIZE, fetches: 0 });
  const { limit, fetches } = page.key === key ? page : { limit: LIST_PAGE_SIZE, fetches: 0 };
  if (page.key !== key) setPage({ key, limit, fetches });
  const overflow = matches.length > limit;
  const { hasMore, filling, ...list } = listWindow(
    matches,
    limit,
    exhausted,
    // The last automatic batch is still awaited as one.
    fetches >= AUTO_FETCH_LIMIT && !fetching,
  );
  const countFetch = useCallback(
    () => setPage((current) => ({ ...current, fetches: current.fetches + 1 })),
    [],
  );
  return {
    ...list,
    filling,
    countFetch,
    pagination: {
      hasMore,
      isLoadingMore: filling && !list.isLoading,
      // A click shows the next screenful, or resumes a search that spent its automatic fetches; either way they are granted again.
      loadMore: () => {
        if (hasMore) setPage({ key, limit: overflow ? limit + LIST_PAGE_SIZE : limit, fetches: 0 });
      },
    },
  };
}

/** The server can discard a whole batch after applying permissions and filters.
 * Convex retains the ordered pages and supplies a new loadMore for each cursor. */
export function useListQuery<Q extends PaginatedQueryReference>(
  query: Q,
  args: PaginatedQueryArgs<Q> | 'skip',
  batchSize = LIST_PAGE_SIZE,
) {
  const { results, status, loadMore } = useAuthPaginatedQuery(query, args, {
    initialNumItems: batchSize + 1,
  });
  const key = JSON.stringify([getFunctionName(query), args]);
  const { countFetch, ...list } = useListWindow(
    key,
    results,
    status === 'Exhausted',
    status === 'LoadingMore',
  );
  useEffect(() => {
    if (!list.filling || status !== 'CanLoadMore') return;
    countFetch();
    loadMore(batchSize);
  }, [list.filling, status, loadMore, batchSize, countFetch]);
  return list;
}

/** Small collections already loaded in full, after local search and filtering. */
export function useLocalList<T>(matches: T[], filters: object = {}) {
  return useListWindow(JSON.stringify(filters), matches, true);
}
