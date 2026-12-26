/** Cursor pagination of the leads list: index selection, residual filtering that leaves sparse pages, and cursor continuity. */
import { describe, expect, test } from 'bun:test';
import type { LeadAdvancedFilter } from '../../convex/_lib/validators/filters';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import {
  asIdentity,
  createTestConvex,
  seedEmployee,
  seedLead,
  matchingLeads,
  leadTotals,
} from './helpers';

type Page = { page: Doc<'leads'>[]; isDone: boolean; continueCursor: string };

async function setup() {
  const t = createTestConvex();
  const emp = await seedEmployee(t, { email: 'agent@example.com' });
  const as = asIdentity(t, emp.identity);
  return { t, emp, as };
}

type PageArgs = Partial<{
  sortField: 'recent' | 'lastName' | 'lifecycleStage';
  sortDirection: 'asc' | 'desc';
  lifecycleStages: string[];
  ownerIds: Id<'users'>[];
  listIds: Id<'leadLists'>[];
  search: string;
  advancedFilter: LeadAdvancedFilter;
  isRedFlagged: boolean;
}>;

/** Walk the cursor to exhaustion, returning all pages' rows plus page sizes. */
async function collectAllPages(
  as: ReturnType<typeof asIdentity>,
  args: PageArgs,
  numItems: number,
) {
  const rows: Doc<'leads'>[] = [];
  const pageSizes: number[] = [];
  let cursor: string | null = null;
  for (;;) {
    const res: Page = await as.query(api.features.leads.queries.listLeadsPaginated, {
      ...args,
      paginationOpts: { numItems, cursor },
    });
    rows.push(...res.page);
    pageSizes.push(res.page.length);
    if (res.isDone) return { rows, pageSizes };
    cursor = res.continueCursor;
  }
}

describe('listLeadsPaginated', () => {
  test('walks the whole table across pages without duplicates, most recent first', async () => {
    const { t, as } = await setup();
    const ids: Id<'leads'>[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(await seedLead(t, { email: `walk-${i}@example.com` }));
    }

    const { rows, pageSizes } = await collectAllPages(as, {}, 2);
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((r) => r._id)).size).toBe(5);
    expect(pageSizes).toEqual([2, 2, 1]);
    // Default sort: newest first.
    const times = rows.map((r) => r._creationTime);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  test('a single-status filter rides the index and returns dense pages', async () => {
    const { t, as } = await setup();
    for (let i = 0; i < 4; i++) await seedLead(t, { lifecycleStage: 'lead' });
    for (let i = 0; i < 3; i++) await seedLead(t, { lifecycleStage: 'customer' });

    const { rows, pageSizes } = await collectAllPages(as, { lifecycleStages: ['lead'] }, 2);
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.lifecycleStage === 'lead')).toBe(true);
    // Index-served predicate: pages are dense (no filtered-out rows consumed).
    expect(pageSizes).toEqual([2, 2]);
  });

  test('a single assignee (with and without a status) rides the assignee index', async () => {
    const { t, emp, as } = await setup();
    const other = await seedEmployee(t, { email: 'other@example.com' });
    await seedLead(t, { ownerIds: [emp.userId], lifecycleStage: 'lead' });
    await seedLead(t, { ownerIds: [emp.userId], lifecycleStage: 'customer' });
    await seedLead(t, { ownerIds: [other.userId], lifecycleStage: 'lead' });
    await seedLead(t, {});

    const mine = await collectAllPages(as, { ownerIds: [emp.userId] }, 10);
    expect(mine.rows).toHaveLength(2);
    expect(mine.rows.every((r) => r.ownerIds.includes(emp.userId))).toBe(true);

    const mineNew = await collectAllPages(
      as,
      { ownerIds: [emp.userId], lifecycleStages: ['lead'] },
      10,
    );
    expect(mineNew.rows).toHaveLength(1);
    expect(mineNew.rows[0]?.lifecycleStage).toBe('lead');
  });

  test('residual filters yield sparse pages but the cursor still finds every match', async () => {
    const { t, as } = await setup();
    // The 2 matches are far apart so they land on different raw pages; isRedFlagged is a residual predicate, no index serves it.
    await seedLead(t, { isRedFlagged: true, email: 'far-1@example.com' });
    for (let i = 0; i < 4; i++) await seedLead(t, { email: `noise-${i}@example.com` });
    await seedLead(t, { isRedFlagged: true, email: 'far-2@example.com' });

    const { rows, pageSizes } = await collectAllPages(as, { isRedFlagged: true }, 2);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.isRedFlagged)).toBe(true);
    // Sparse pages are expected: raw pages of 2 minus non-matching rows.
    expect(pageSizes.some((n) => n < 2)).toBe(true);
  });

  test('soft-deleted leads never appear', async () => {
    const { t, as } = await setup();
    await seedLead(t, { email: 'alive@example.com' });
    await seedLead(t, { email: 'dead@example.com', deletedAt: Date.now() });

    const { rows } = await collectAllPages(as, {}, 10);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.email).toBe('alive@example.com');
  });

  test('sorting by lastName follows the by_lastName index in both directions', async () => {
    const { t, as } = await setup();
    for (const name of ['Zola', 'Arnaud', 'Moreau']) {
      await seedLead(t, { lastName: name });
    }

    const asc = await collectAllPages(as, { sortField: 'lastName', sortDirection: 'asc' }, 2);
    expect(asc.rows.map((r) => r.lastName)).toEqual(['Arnaud', 'Moreau', 'Zola']);
    const desc = await collectAllPages(as, { sortField: 'lastName', sortDirection: 'desc' }, 2);
    expect(desc.rows.map((r) => r.lastName)).toEqual(['Zola', 'Moreau', 'Arnaud']);
  });

  test('list membership is applied per page', async () => {
    const { t, emp, as } = await setup();
    const listId = await as.mutation(api.features.leadLists.mutations.createLeadList, {
      name: 'Pagination',
    });
    const inList = await seedLead(t, { email: 'member@example.com' });
    await seedLead(t, { email: 'outsider@example.com' });
    await t.run(async (ctx) => {
      await ctx.db.insert('leadListMembers', { listId, leadId: inList, addedBy: emp.userId });
    });

    const { rows } = await collectAllPages(as, { listIds: [listId] }, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?._id).toBe(inList);
  });
});

test('Prénom contient Nicolas: the table, totals and campaign preview agree past consecutive empty pages', async () => {
  const { t, as } = await setup();
  const expected: Id<'leads'>[] = [];
  for (let i = 0; i < 720; i++) {
    const match = i < 3 || i >= 682;
    const id = await seedLead(t, {
      firstName: match ? 'Jean-Nicolas' : 'Anne',
      lastName: String(i).padStart(3, '0'),
    });
    if (match) expected.push(id);
  }
  const advancedFilter: LeadAdvancedFilter = {
    combinator: 'and',
    groups: [
      {
        combinator: 'and',
        rules: [
          {
            field: { kind: 'standard', field: 'firstName' },
            operator: 'contains',
            value: 'Nicolas',
          },
        ],
      },
    ],
  };
  const { rows, pageSizes } = await collectAllPages(
    as,
    {
      advancedFilter,
      sortField: 'lastName',
      sortDirection: 'asc',
    },
    50,
  );
  expect(pageSizes[0]).toBe(3);
  expect(pageSizes.slice(1, 13)).toEqual(Array(12).fill(0));
  expect(rows.map((row) => row._id)).toEqual(expected);
  expect((await leadTotals(as, { advancedFilter })).total).toBe(41);
  expect((await matchingLeads(as, { advancedFilter })).leadIds).toEqual(expected);
});
