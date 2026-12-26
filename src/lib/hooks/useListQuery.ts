import { useEffect, useState } from 'react';
import type { PaginatedQueryArgs, PaginatedQueryReference } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { useAuthPaginatedQuery } from '@crm/widgets/convex-auth';
import { LIST_PAGE_SIZE, listWindow } from '../listPagination';

/** Reset in the same render as the cursor, including when returning to an earlier filter. */
function useListWindow<T>(key: string, matches: T[], exhausted: boolean) {
  const [page, setPage] = useState({ key, limit: LIST_PAGE_SIZE });
  const limit = page.key === key ? page.limit : LIST_PAGE_SIZE;
  if (page.key !== key) setPage({ key, limit });
  const { hasMore, filling, ...list } = listWindow(matches, limit, exhausted);
  return {
    ...list,
    filling,
    pagination: {
      hasMore,
      isLoadingMore: filling && !list.isLoading,
      loadMore: () => {
        if (hasMore) setPage({ key, limit: limit + LIST_PAGE_SIZE });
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
  const list = useListWindow(key, results, status === 'Exhausted');
  useEffect(() => {
    if (list.filling && status === 'CanLoadMore') loadMore(batchSize);
  }, [list.filling, status, loadMore, batchSize]);
  return list;
}

/** Small collections already loaded in full, after local search and filtering. */
export function useLocalList<T>(matches: T[], filters: object = {}) {
  return useListWindow(JSON.stringify(filters), matches, true);
}
