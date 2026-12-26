export const LIST_PAGE_SIZE = 50;
export const FILTERED_BATCH_SIZE = 250;

/** Batches fetched without a click for one screenful: a rare match never walks a huge table unasked. */
export const AUTO_FETCH_LIMIT = 10;

/** A full page alone doesn't prove there is another match. Keep the overflow
 * in the cursor query and expose the next button only after finding one.
 * `paused`: the automatic fetches are spent, the button continues the search. */
export function listWindow<T>(matches: T[], limit: number, exhausted: boolean, paused = false) {
  const overflow = matches.length > limit;
  const filling = !exhausted && !overflow && !paused;
  return {
    results: overflow ? matches.slice(0, limit) : matches,
    total: exhausted ? matches.length : undefined,
    isLoading: filling && matches.length === 0,
    hasMore: overflow || (paused && !exhausted),
    filling,
  };
}

/** Convex reads at most 1,024 candidates of a search, then ends the cursor as it
 * does a complete list: only a count that stayed under its limit proves the total. */
export function searchTotal(
  total: number | undefined,
  search: string | undefined,
  count: { capped: boolean } | undefined,
) {
  return search && (!count || count.capped) ? undefined : total;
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
