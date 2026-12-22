import { expect, test } from 'bun:test';
import { addUp } from '../../src/lib/tally';

test('the tallies of the pages add up, name by name', () => {
  expect(
    addUp([
      { total: 3, byStage: { new: { count: 1, amount: 10 } } },
      { total: 2, byStage: { new: { count: 1, amount: 5 }, won: { count: 1, amount: 7 } } },
    ]),
  ).toEqual({
    total: 5,
    byStage: { new: { count: 2, amount: 15 }, won: { count: 1, amount: 7 } },
  });
  expect(addUp([])).toBeUndefined();
});
