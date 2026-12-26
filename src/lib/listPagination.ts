export const LIST_PAGE_SIZE = 50;
export const FILTERED_BATCH_SIZE = 250;

/** A full page alone doesn't prove there is another match. Keep the overflow
 * in the cursor query and expose the next button only after finding one. */
export function listWindow<T>(matches: T[], limit: number, exhausted: boolean) {
  const hasMore = matches.length > limit;
  const filling = !exhausted && !hasMore;
  return {
    results: hasMore ? matches.slice(0, limit) : matches,
    total: exhausted ? matches.length : undefined,
    isLoading: filling && matches.length === 0,
    hasMore,
    filling,
  };
}

/** A partial tally is only a lower bound and can lag behind the list. */
export function listSummary(
  noun: string,
  shown: number,
  total: number | undefined,
  count?: { total: number; capped: boolean },
) {
  const exact = total ?? (count && !count.capped && count.total >= shown ? count.total : undefined);
  return exact === undefined ? `${shown} résultat(s) affiché(s)` : `${shown} sur ${exact} ${noun}`;
}
