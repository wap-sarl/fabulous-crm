import { describe, expect, test } from 'bun:test';
import { LIST_PAGE_SIZE, listSummary, listWindow, searchTotal } from '../../src/lib/listPagination';
import { filterByName } from '../../src/lib/listSearch';

describe('pages of matching rows', () => {
  test('an empty first batch stays loading until the cursor ends', () => {
    expect(listWindow([], LIST_PAGE_SIZE, false)).toMatchObject({
      filling: true,
      isLoading: true,
      hasMore: false,
      total: undefined,
    });
    expect(listWindow([], LIST_PAGE_SIZE, true)).toMatchObject({
      filling: false,
      isLoading: false,
      hasMore: false,
      total: 0,
    });
  });

  test('automatic filling crosses empty batches on the first and following pages', () => {
    const ids = Array.from({ length: 113 }, (_, i) => i);
    const batches = [
      ids.slice(0, 3),
      ...Array<number[]>(14).fill([]),
      ids.slice(3, 70),
      [],
      [],
      ids.slice(70, 100),
      [],
      ids.slice(100),
    ];
    const loaded: number[] = [];
    for (const limit of [50, 100, 150]) {
      let page = listWindow(loaded, limit, !batches.length);
      while (page.filling) {
        loaded.push(...batches.shift()!);
        page = listWindow(loaded, limit, !batches.length);
      }
      expect(page.results).toEqual(ids.slice(0, limit));
      expect(page.hasMore).toBe(limit < ids.length);
      if (limit === 50) expect(loaded).toHaveLength(70);
    }
    expect(batches).toHaveLength(0);
  });

  test('the next button requires a real extra match, even at an exact multiple of 50', () => {
    expect(LIST_PAGE_SIZE).toBe(50);
    const ids = Array.from({ length: 123 }, (_, i) => i + 1);
    expect(listWindow(ids.slice(0, 3), 50, false)).toMatchObject({
      results: [1, 2, 3],
      filling: true,
      isLoading: false,
      hasMore: false,
    });
    expect(listWindow(ids.slice(0, 50), 50, false).filling).toBe(true);
    expect(listWindow(ids.slice(0, 50), 50, true).hasMore).toBe(false);
    expect(listWindow(ids.slice(0, 100), 100, true).hasMore).toBe(false);
    for (const limit of [50, 100, 150]) {
      const page = listWindow(ids, limit, true);
      expect(page.results).toEqual(ids.slice(0, limit));
      expect(page.total).toBe(123);
      expect(page.hasMore).toBe(limit < 123);
      expect(page.filling).toBe(false);
    }
  });

  test('a search out of automatic fetches waits for a click, with what it found', () => {
    expect(listWindow([1, 2, 3], 50, false, true)).toMatchObject({
      results: [1, 2, 3],
      filling: false,
      isLoading: false,
      hasMore: true,
      total: undefined,
    });
    expect(listWindow([], 50, false, true)).toMatchObject({ isLoading: false, hasMore: true });
    // The end of the cursor still closes the list.
    expect(listWindow([1, 2, 3], 50, true, true)).toMatchObject({ hasMore: false, total: 3 });
  });

  test('the total of a search is exact only under the limit of its candidates', () => {
    expect(searchTotal(12, 'martin', { capped: true })).toBeUndefined();
    expect(searchTotal(12, 'martin', undefined)).toBeUndefined();
    expect(searchTotal(12, 'martin', { capped: false })).toBe(12);
    expect(searchTotal(12, undefined, { capped: true })).toBe(12);
  });

  test('a capped or stale tally is never presented as a total', () => {
    const capped = { total: 41, capped: true };
    expect(listSummary('lead(s)', 3, undefined, capped)).not.toContain('41');
    expect(listSummary('lead(s)', 50, undefined, { total: 41, capped: false })).not.toContain('41');
    expect(listSummary('lead(s)', 50, undefined, { total: 74, capped: false })).toContain('74');
    expect(listSummary('lead(s)', 48, 48, capped)).toContain('48');
  });

  test('local search folds case and accents before slicing', () => {
    const rows = Array.from({ length: 152 }, (_, id) => ({ id, name: id < 100 ? 'Autre' : 'Été' }));
    const matches = filterByName(rows, '  ETE ');
    expect(listWindow(matches, LIST_PAGE_SIZE, true)).toMatchObject({
      results: rows.slice(100, 150),
      hasMore: true,
      total: 52,
    });
    expect(listWindow(matches, 100, true).results).toEqual(rows.slice(100));
  });
});
