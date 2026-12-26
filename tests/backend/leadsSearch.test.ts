import { describe, expect, test } from 'bun:test';
import { api } from '../../convex/_generated/api';
import { asIdentity, createTestConvex, matchingLeads, seedEmployee, seedLead } from './helpers';

async function setup() {
  const t = createTestConvex();
  const emp = await seedEmployee(t, { email: 'agent@example.com' });
  const as = asIdentity(t, emp.identity);
  return { t, emp, as };
}

async function searchLeads(as: ReturnType<typeof asIdentity>, search: string, extra = {}) {
  const res = await as.query(api.features.leads.queries.listLeadsPaginated, {
    search,
    ...extra,
    paginationOpts: { numItems: 10, cursor: null },
  });
  return res.page;
}

describe('lead search (by_searchText index)', () => {
  test('is accent-insensitive: "helene" finds Hélène', async () => {
    const { as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Hélène',
      lastName: 'Lefèvre',
      email: 'helene@example.com',
    });
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Marc',
      lastName: 'Durand',
      email: 'marc@example.com',
    });

    const page = await searchLeads(as, 'helene');
    expect(page.map((l) => l._id)).toEqual([leadId]);
    // Accented query, unaccented data direction too.
    expect((await searchLeads(as, 'lefèvre')).map((l) => l._id)).toEqual([leadId]);
  });

  test('matches word prefixes and email fragments', async () => {
    const { as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Marie',
      lastName: 'Curie',
      email: 'marie.curie@radium.fr',
    });

    expect((await searchLeads(as, 'mar')).map((l) => l._id)).toEqual([leadId]);
    // Punctuation-split email: the domain is its own token.
    expect((await searchLeads(as, 'radium')).map((l) => l._id)).toEqual([leadId]);
  });

  test('searchText follows identity updates', async () => {
    const { as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Ancien',
      lastName: 'Nom',
      email: 'a@example.com',
    });
    await as.mutation(api.features.leads.mutations.updateLead, {
      leadId,
      lastName: 'Nouveau',
    });

    expect((await searchLeads(as, 'nouveau')).map((l) => l._id)).toEqual([leadId]);
    expect(await searchLeads(as, 'nom')).toHaveLength(0);
  });

  test('other filters stay residual on the search path', async () => {
    const { as } = await setup();
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Paul',
      lastName: 'Test',
      email: 'p1@example.com',
    });
    const converted = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Paul',
      lastName: 'Test',
      email: 'p2@example.com',
      lifecycleStage: 'customer',
    });

    const page = await searchLeads(as, 'paul', { lifecycleStages: ['customer'] });
    expect(page.map((l) => l._id)).toEqual([converted]);
  });

  test('campaign search is accent-insensitive too', async () => {
    const { as } = await setup();
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Hélène',
      lastName: 'Lefèvre',
      email: 'helene@example.com',
    });

    const result = await matchingLeads(as, {
      search: 'helene',
    });
    expect(result.leadIds).toEqual([leadId]);
  });
});

test('the table and audience use the same indexed words, last prefix and company or phone', async () => {
  const { as } = await setup();
  const companyId = await as.mutation(api.features.companies.mutations.createCompany, {
    name: 'Équinoxe',
  });
  const id = await as.mutation(api.features.leads.mutations.createLead, {
    firstName: 'Hélène',
    lastName: 'Martin',
    email: 'helene@example.com',
    companyId,
    phone: '06 12 34 56 78',
    lifecycleStage: 'customer',
  });
  await as.mutation(api.features.leads.mutations.createLead, {
    firstName: 'Hélène',
    lastName: 'Duval',
    email: 'duval@example.com',
    lifecycleStage: 'lead',
  });
  for (const search of [
    'helene mar',
    'ÉQUINO',
    '0612345678',
    'helene@example.com',
    'Hélène Martin <helene@example.com>',
    'lène',
    '...',
  ]) {
    const expected = ['lène', '...'].includes(search) ? [] : [id];
    const listed = await searchLeads(as, search);
    expect(listed.map((lead) => lead._id)).toEqual(expected);
    expect((await matchingLeads(as, { search })).leadIds).toEqual(expected);
  }
  expect(
    (await matchingLeads(as, { search: 'hel', lifecycleStages: ['customer'] })).leadIds,
  ).toEqual([id]);
});

test('the lead picker finds an address past the first hits on its name', async () => {
  const { t, as } = await setup();
  for (let i = 0; i < 25; i++) {
    await seedLead(t, { firstName: 'Jean', lastName: `N${i}`, email: `contact${i}@example.com` });
  }
  const id = await seedLead(t, { firstName: 'Jean', lastName: 'Acme', email: 'jean@acme.fr' });
  const found = await as.query(api.features.leads.queries.searchLeads, { search: 'jean@' });
  expect(found.map((lead) => lead._id)).toEqual([id]);
});
