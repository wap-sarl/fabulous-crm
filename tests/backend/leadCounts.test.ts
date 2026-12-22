import { describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { countLiveLeadsByOwner } from '../../convex/lib/leads/aggregates';
import { deleteListMember } from '../../convex/lib/leadLists/members';
import { asIdentity, createTestConvex, seedEmployee, type T, seedLead, totalsOf } from './helpers';

async function setup() {
  const t = createTestConvex();
  const emp = await seedEmployee(t, { email: 'agent@example.com' });
  const as = asIdentity(t, emp.identity);
  return { t, emp, as };
}

async function countByOwner(t: T, owner: Id<'users'> | null) {
  return await t.run((ctx) => countLiveLeadsByOwner(ctx, owner));
}

describe('countLeadsByLifecycleStage (aggregate-backed)', () => {
  test('creations land in their status bucket and the total', async () => {
    const { as } = await setup();
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'A',
      lastName: 'A',
      email: 'a@example.com',
    });
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'B',
      lastName: 'B',
      email: 'b@example.com',
      lifecycleStage: 'customer',
    });

    const counts = await as.query(api.features.leads.queries.countLeadsByLifecycleStage, {});
    expect(counts.total).toBe(2);
    expect(counts.byStage.lead).toBe(1);
    expect(counts.byStage.customer).toBe(1);
  });

  test('a status change moves the lead between buckets', async () => {
    const { as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'A',
      lastName: 'A',
      email: 'a@example.com',
    });

    await as.mutation(api.features.leads.mutations.updateLead, {
      leadId,
      lifecycleStage: 'sql',
    });

    const counts = await as.query(api.features.leads.queries.countLeadsByLifecycleStage, {});
    expect(counts.total).toBe(1);
    expect(counts.byStage.lead).toBe(0);
    expect(counts.byStage.sql).toBe(1);
  });

  test('a soft delete leaves the live counts', async () => {
    const { as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'A',
      lastName: 'A',
      email: 'a@example.com',
    });
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'B',
      lastName: 'B',
      email: 'b@example.com',
    });

    await as.mutation(api.features.leads.mutations.deleteLead, { leadId });

    const counts = await as.query(api.features.leads.queries.countLeadsByLifecycleStage, {});
    expect(counts.total).toBe(1);
    expect(counts.byStage.lead).toBe(1);
  });

  test('the CSV import upsert counts each lead exactly once', async () => {
    const { as } = await setup();
    const rows = [
      { firstName: 'A', lastName: 'A', email: 'a@example.com' },
      { firstName: 'B', lastName: 'B', email: 'b@example.com' },
    ];
    await as.mutation(api.features.leads.mutations.importLeads, { rows });
    // Re-import: updates, not duplicates.
    await as.mutation(api.features.leads.mutations.importLeads, { rows });

    const counts = await as.query(api.features.leads.queries.countLeadsByLifecycleStage, {});
    expect(counts.total).toBe(2);
  });
});

describe('leadsByOwner aggregate', () => {
  test('assignment moves a lead between owner namespaces', async () => {
    const { t, emp, as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'A',
      lastName: 'A',
      email: 'a@example.com',
    });
    expect(await countByOwner(t, null)).toBe(1);
    expect(await countByOwner(t, emp.userId)).toBe(0);

    await as.mutation(api.features.leads.mutations.updateLead, {
      leadId,
      ownerIds: [emp.userId],
    });
    expect(await countByOwner(t, null)).toBe(0);
    expect(await countByOwner(t, emp.userId)).toBe(1);
  });
});

describe('rows written past the triggers, as `convex import` does', () => {
  test('are in the filtered counts at once, and in the counters after a recount, once', async () => {
    const { t, emp, as } = await setup();
    const { countLeadsByLifecycleStage } = api.features.leads.queries;
    await as.mutation(api.features.leads.mutations.createLead, { firstName: 'A', lastName: 'A' });
    const companyId = await as.mutation(api.features.companies.mutations.createCompany, {
      name: 'Acme',
    });
    const pipelineId = await as.mutation(api.features.deals.mutations.ensureDefaultPipeline, {});
    await as.mutation(api.features.deals.mutations.createDeal, { title: 'D', amount: 100 });
    const listId = await as.mutation(api.features.leadLists.mutations.createLeadList, {
      name: 'Liste',
    });
    const leadId = await seedLead(t, { ownerIds: [emp.userId], lifecycleStage: 'lead', companyId });
    await seedLead(t, { ownerIds: [emp.userId], deletedAt: 1 });
    await t.run(async (ctx) => {
      await ctx.db.insert('leadListMembers', { listId, leadId });
      for (const table of ['companies', 'deals'] as const) {
        const row = await ctx.db.query(table).first();
        if (!row) throw new Error(`no ${table}`);
        const { _id, _creationTime, ...fields } = row;
        await ctx.db.insert(table, fields as never);
      }
    });
    const counters = async () => ({
      leads: (await as.query(countLeadsByLifecycleStage, {})).total,
      owned: await countByOwner(t, emp.userId),
      contacts: (await as.query(api.features.companies.queries.getCompany, { companyId }))
        ?.contactCount,
      companies: (await as.query(api.features.companies.queries.countCompanies, {})).total,
      deals: (await as.query(api.features.deals.queries.getPipelineStats, { pipelineId }))?.open,
      members: (await as.query(api.features.leadLists.queries.listLeadLists, {}))[0].memberCount,
    });
    const before = { leads: 1, owned: 0, contacts: 0, companies: 1, members: 0 };
    expect(await counters()).toEqual({ ...before, deals: { count: 1, amount: 100 } });
    const { countLeadsPaginated } = api.features.leads.queries;
    expect((await totalsOf(as, countLeadsPaginated, { ownerIds: [emp.userId] })).total).toBe(1);

    for (let run = 0; run < 2; run++) {
      const args = { cursor: null, dryRun: false };
      await t.mutation(internal.migrations.countLeads, args);
      await t.mutation(internal.migrations.countCompanies, args);
      await t.mutation(internal.migrations.countDeals, args);
      await t.mutation(internal.migrations.countActivities, args);
      await t.mutation(internal.migrations.countListMembers, args);
      const after = { leads: 2, owned: 1, contacts: 1, companies: 2, members: 1 };
      expect(await counters()).toEqual({ ...after, deals: { count: 2, amount: 200 } });
    }
  });

  test('a list member the counter never saw can still be removed', async () => {
    const { t, as } = await setup();
    const listId = await as.mutation(api.features.leadLists.mutations.createLeadList, {
      name: 'Liste',
    });
    const leadId = await seedLead(t, {});
    await t.run(async (ctx) => {
      const member = await ctx.db.get(await ctx.db.insert('leadListMembers', { listId, leadId }));
      if (member) await deleteListMember(ctx, member);
      expect(await ctx.db.query('leadListMembers').first()).toBeNull();
    });
  });
});

test('the companies and the deals are counted under the filters their lists take', async () => {
  const { as } = await setup();
  for (const name of ['Acme', 'Acme Nord', 'Globex']) {
    await as.mutation(api.features.companies.mutations.createCompany, { name });
  }
  const { countCompaniesPaginated } = api.features.companies.queries;
  expect((await totalsOf(as, countCompaniesPaginated, {})).total).toBe(3);
  expect((await totalsOf(as, countCompaniesPaginated, { search: 'acme' })).total).toBe(2);

  const pipelineId = await as.mutation(api.features.deals.mutations.ensureDefaultPipeline, {});
  for (const [title, amount, stageKey] of [
    ['Contrat A', 100, 'new'],
    ['Contrat B', 250, 'won'],
    ['Audit', 40, 'new'],
  ] as const) {
    await as.mutation(api.features.deals.mutations.createDeal, { title, amount, stageKey });
  }
  const { countDealsPaginated } = api.features.deals.queries;
  expect(await totalsOf(as, countDealsPaginated, { pipelineId, search: 'contrat' })).toMatchObject({
    total: 2,
    byStage: { new: { count: 1, amount: 100 }, won: { count: 1, amount: 250 } },
    byStatus: { open: { count: 1, amount: 100 }, won: { count: 1, amount: 250 } },
  });
});
