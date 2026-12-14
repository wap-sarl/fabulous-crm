import { describe, expect, test } from 'bun:test';
import { API_SCOPES } from '../../convex/_lib/validators/apiKeys';
import { apiCall, createKey, errorCode } from './apiClient';
import { asIdentity, createTestConvex, seedEmployee, seedLead, type T } from './helpers';

type Page = {
  data: { id: string; email?: string | null; name?: string }[];
  nextCursor: string | null;
};

async function setup() {
  const t = createTestConvex();
  const emp = await seedEmployee(t, { email: 'agent@example.com', role: 'admin' });
  const as = asIdentity(t, emp.identity);
  const { key } = await createKey(as);
  const define = (entityType: 'lead' | 'company' | 'deal', type: 'number' | 'select') =>
    t.run((ctx) =>
      ctx.db.insert('propertyDefinitions', {
        entityType,
        label: `Prop ${type}`,
        type,
        options: type === 'select' ? [{ value: 'gold', label: 'Gold' }] : undefined,
        showInTable: false,
        updatedAt: Date.now(),
        createdBy: emp.userId,
      }),
    );
  return { t, as, key, define };
}

const search = (t: T, key: string, entity: string, body: unknown) =>
  apiCall(t, 'POST', `${entity}/search`, key, body);

async function emails(res: Response): Promise<string[]> {
  expect(res.status).toBe(200);
  return ((await res.json()) as Page).data.map((c) => c.email ?? '').sort();
}

const filter = (propertyName: string, operator: string, extra: Record<string, unknown> = {}) => ({
  filterGroups: [{ filters: [{ propertyName, operator, ...extra }] }],
});

describe('public API search', () => {
  test('contacts filter on a custom property with every operator family', async () => {
    const { t, key, define } = await setup();
    const score = await define('lead', 'number');
    const tier = await define('lead', 'select');
    await seedLead(t, { email: 'a@x.fr', customProperties: { [score]: 5, [tier]: 'gold' } });
    await seedLead(t, { email: 'b@x.fr', customProperties: { [score]: 15 } });
    await seedLead(t, { email: 'c@x.fr' });

    expect(
      await emails(await search(t, key, 'contacts', filter(score, 'EQ', { value: 5 }))),
    ).toEqual(['a@x.fr']);
    expect(
      await emails(await search(t, key, 'contacts', filter(score, 'GTE', { value: 10 }))),
    ).toEqual(['b@x.fr']);
    expect(
      await emails(
        await search(t, key, 'contacts', filter(score, 'BETWEEN', { value: 1, highValue: 15 })),
      ),
    ).toEqual(['a@x.fr', 'b@x.fr']);
    expect(
      await emails(await search(t, key, 'contacts', filter(tier, 'IN', { values: ['gold'] }))),
    ).toEqual(['a@x.fr']);
    expect(await emails(await search(t, key, 'contacts', filter(score, 'HAS_PROPERTY')))).toEqual([
      'a@x.fr',
      'b@x.fr',
    ]);
    expect(
      await emails(await search(t, key, 'contacts', filter(score, 'NOT_HAS_PROPERTY'))),
    ).toEqual(['c@x.fr']);
    // Standard field, matched lowercased.
    expect(
      await emails(await search(t, key, 'contacts', filter('email', 'EQ', { value: 'C@X.FR' }))),
    ).toEqual(['c@x.fr']);
  });

  test('groups are OR-ed, filters within a group AND-ed, query narrows', async () => {
    const { t, key, define } = await setup();
    const score = await define('lead', 'number');
    await seedLead(t, { email: 'a@x.fr', lastName: 'Martin', customProperties: { [score]: 5 } });
    await seedLead(t, { email: 'b@x.fr', lastName: 'Durand', customProperties: { [score]: 5 } });
    await seedLead(t, { email: 'c@x.fr', lastName: 'Martin' });

    const body = {
      filterGroups: [
        {
          filters: [
            { propertyName: score, operator: 'EQ', value: 5 },
            { propertyName: 'lastName', operator: 'EQ', value: 'Durand' },
          ],
        },
        { filters: [{ propertyName: 'email', operator: 'EQ', value: 'c@x.fr' }] },
      ],
    };
    expect(await emails(await search(t, key, 'contacts', body))).toEqual(['b@x.fr', 'c@x.fr']);
    expect(await emails(await search(t, key, 'contacts', { query: 'martin' }))).toEqual([
      'a@x.fr',
      'c@x.fr',
    ]);
    expect(
      await emails(
        await search(t, key, 'contacts', { ...filter(score, 'HAS_PROPERTY'), query: 'martin' }),
      ),
    ).toEqual(['a@x.fr']);
  });

  test('a sparse filter fills the page and paging with after does not repeat', async () => {
    const { t, key, define } = await setup();
    const score = await define('lead', 'number');
    await seedLead(t, { email: 'old@x.fr', customProperties: { [score]: 1 } });
    for (let i = 0; i < 30; i++) await seedLead(t, { email: `noise${i}@x.fr` });
    await seedLead(t, { email: 'new@x.fr', customProperties: { [score]: 1 } });

    const first = (await (
      await search(t, key, 'contacts', { ...filter(score, 'EQ', { value: 1 }), limit: 1 })
    ).json()) as Page;
    expect(first.data.map((c) => c.email)).toEqual(['new@x.fr']);
    expect(first.nextCursor).not.toBeNull();
    const second = (await (
      await search(t, key, 'contacts', {
        ...filter(score, 'EQ', { value: 1 }),
        limit: 1,
        after: first.nextCursor,
      })
    ).json()) as Page;
    expect(second.data.map((c) => c.email)).toEqual(['old@x.fr']);
  });

  test('companies and deals search on custom properties too', async () => {
    const { t, key, define } = await setup();
    const size = await define('company', 'number');
    const prio = await define('deal', 'select');
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert('companies', {
        name: 'Acme',
        country: 'FR',
        ownerIds: [],
        updatedAt: now,
        customProperties: { [size]: 50 },
      });
      await ctx.db.insert('companies', {
        name: 'Globex',
        country: 'FR',
        ownerIds: [],
        updatedAt: now,
      });
      const pipelineId = await ctx.db.insert('pipelines', {
        name: 'Ventes',
        stages: [{ key: 'new', label: 'Nouveau', kind: 'open' }],
        updatedAt: now,
      });
      const deal = {
        currency: 'EUR',
        pipelineId,
        stageKey: 'new',
        status: 'open' as const,
        ownerIds: [],
        updatedAt: now,
      };
      await ctx.db.insert('deals', {
        ...deal,
        title: 'Gros contrat',
        customProperties: { [prio]: 'gold' },
      });
      await ctx.db.insert('deals', { ...deal, title: 'Petit contrat' });
    });

    const companies = (await (
      await search(t, key, 'companies', filter(size, 'GT', { value: 10 }))
    ).json()) as Page;
    expect(companies.data.map((c) => c.name)).toEqual(['Acme']);
    const deals = (await (
      await search(t, key, 'deals', filter(prio, 'EQ', { value: 'gold' }))
    ).json()) as {
      data: { title: string }[];
    };
    expect(deals.data.map((d) => d.title)).toEqual(['Gros contrat']);
    const byTitle = (await (await search(t, key, 'deals', { query: 'petit' })).json()) as {
      data: { title: string }[];
    };
    expect(byTitle.data.map((d) => d.title)).toEqual(['Petit contrat']);
  });

  test('refuses what it cannot honour', async () => {
    const { t, key, define } = await setup();
    const tier = await define('lead', 'select');
    const companyProp = await define('company', 'number');
    const bad = async (body: unknown, code: string) => {
      const res = await search(t, key, 'contacts', body);
      expect(res.status).toBe(400);
      expect(await errorCode(res)).toBe(code);
    };
    // An empty value would match every contact.
    await bad(filter('email', 'EQ', { value: '' }), 'invalid_search');
    await bad(filter('email', 'EQ'), 'invalid_search');
    await bad(filter('lastName', 'GTE', { value: '' }), 'invalid_search');
    await bad(filter('lastName', 'BETWEEN', { value: 'a', highValue: '' }), 'invalid_search');
    await bad(filter(tier, 'IN', { values: [1] }), 'invalid_search');
    await bad(filter('lastName', 'BETWEEN', { value: 'a' }), 'invalid_search');
    await bad({ filterGroups: [{ filters: [] }] }, 'invalid_search');
    await bad(
      {
        filterGroups: Array.from(
          { length: 6 },
          () => filter('email', 'HAS_PROPERTY').filterGroups[0],
        ),
      },
      'invalid_search',
    );
    await bad(filter('nope', 'HAS_PROPERTY'), 'unknown_property');
    // Another entity's definition is not a contact property.
    await bad(filter(companyProp, 'HAS_PROPERTY'), 'unknown_property');
    await bad({ limit: 0 }, 'invalid_limit');
    await bad({ after: 'garbage' }, 'invalid_cursor');
    await bad({ sorts: [] }, 'invalid_fields');
  });

  test('needs the read scope, and spends no write budget', async () => {
    const { t, as } = await setup();
    const { key: dealsOnly } = await createKey(as, ['deals:read']);
    const denied = await search(t, dealsOnly, 'contacts', {});
    expect(denied.status).toBe(403);

    const { key } = await createKey(as, [...API_SCOPES]);
    const real = Date.now;
    const now = real();
    Date.now = () => now;
    try {
      for (let i = 0; i < 300; i++) {
        expect((await apiCall(t, 'DELETE', 'contacts/notanid', key)).status).toBe(404);
      }
      expect((await apiCall(t, 'DELETE', 'contacts/notanid', key)).status).toBe(429);
      // The write bucket is empty; a search is a read.
      expect((await search(t, key, 'contacts', {})).status).toBe(200);
    } finally {
      Date.now = real;
    }
  });
});
