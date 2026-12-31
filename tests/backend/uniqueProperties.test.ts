import { beforeEach, describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { API_SCOPES } from '../../convex/_lib/validators/apiKeys';
import { buildLeadTargetPatch } from '../../convex/lib/leads/targets';
import { apiCall, createKey } from './apiClient';
import { asIdentity, createTestConvex, pinClock, runAll, seedEmployee } from './helpers';

const NOW = Date.parse('2026-09-25T10:00:00Z');
beforeEach(() => {
  pinClock(NOW);
});

const RPPS = '10001234567';
const OTHER = '10007654321';

async function setup(unique = false) {
  const t = createTestConvex();
  const admin = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
  const as = asIdentity(t, admin.identity);
  const rpps = await as.mutation(api.features.properties.mutations.createDefinition, {
    entityType: 'lead',
    label: 'RPPS',
    type: 'rpps',
    showInTable: false,
    unique,
  });
  const create = (firstName: string, value?: string) =>
    as.mutation(api.features.leads.mutations.createLead, {
      firstName,
      lastName: 'Fontaine',
      email: `${firstName.toLowerCase()}@example.com`,
      customProperties: value ? { [rpps]: value } : undefined,
    });
  const write = (leadId: Id<'leads'>, value: string) =>
    as.mutation(api.features.leads.mutations.updateLead, {
      leadId,
      customProperties: { [rpps]: value },
    });
  const turn = async (on: boolean) => {
    await as.mutation(api.features.properties.mutations.setDefinitionUnique, {
      definitionId: rpps,
      unique: on,
    });
  };
  const status = async () => (await t.run((ctx) => ctx.db.get(rpps)))?.unique?.status;
  const rows = () => t.run((ctx) => ctx.db.query('leadUniqueValues').collect());
  const clashes = async () =>
    (
      await as.query(api.features.properties.queries.listUniqueClashes, {
        definitionId: rpps,
        paginationOpts: { numItems: 20, cursor: null },
      })
    ).page;
  const settle = () => runAll(t, NOW);
  return { t, as, rpps, create, write, turn, status, rows, clashes, settle };
}

describe('unique identifiers', () => {
  test('a value already held is refused at creation and on edit, and names the contact that has it', async () => {
    const { create, write } = await setup(true);
    const ada = await create('Ada', RPPS);
    const taken = { data: { code: 'unique_value_taken', reason: 'RPPS', existingId: ada } };
    await expect(create('Bob', '1000 1234 567')).rejects.toMatchObject(taken);
    const bob = await create('Bob', OTHER);
    await expect(write(bob, RPPS)).rejects.toMatchObject(taken);
    // Its own value again is no conflict.
    await write(ada, '1000 1234 567');
  });

  test('a changed value and a deleted contact free theirs', async () => {
    const { as, create, write, rows } = await setup(true);
    const ada = await create('Ada', RPPS);
    await write(ada, OTHER);
    const bob = await create('Bob', RPPS);
    await as.mutation(api.features.leads.mutations.deleteLead, { leadId: bob });
    await create('Eve', RPPS);
    expect((await rows()).map((r) => r.value).sort()).toEqual([RPPS, OTHER]);
  });

  test('turned on over distinct values, it is active once the contacts are read', async () => {
    const { create, turn, status, settle, rows } = await setup();
    await create('Ada', RPPS);
    await create('Bob', OTHER);
    await turn(true);
    expect(await status()).toBe('checking');
    // Written while the check runs: counted once.
    await create('Eve', '10009999999');
    await settle();
    expect(await status()).toBe('active');
    expect(await rows()).toHaveLength(3);
    await expect(create('Tom', RPPS)).rejects.toThrow(/unique_value_taken/);
  });

  test('shared values block it, and it starts by itself once the last one is corrected or merged', async () => {
    const { as, create, write, turn, status, settle, clashes } = await setup();
    const ada = await create('Ada', RPPS);
    const bob = await create('Bob', RPPS);
    const eve = await create('Eve', RPPS);
    await turn(true);
    await settle();
    expect(await status()).toBe('blocked');
    expect((await clashes()).map((c) => c.lead?._id).sort()).toEqual([ada, bob, eve].sort());
    await write(eve, OTHER);
    expect(await status()).toBe('blocked');
    expect(await clashes()).toHaveLength(2);
    await as.mutation(api.features.duplicates.mutations.mergeLeads, {
      survivorId: ada,
      absorbedId: bob,
      fields: {},
    });
    expect(await clashes()).toEqual([]);
    expect(await status()).toBe('active');
  });

  test('a merge moves the identifier to the contact kept', async () => {
    const { t, as, rpps, create, rows } = await setup(true);
    const ada = await create('Ada');
    const bob = await create('Bob', RPPS);
    await as.mutation(api.features.duplicates.mutations.mergeLeads, {
      survivorId: ada,
      absorbedId: bob,
      fields: { customProperties: { [rpps]: RPPS } },
    });
    expect((await t.run((ctx) => ctx.db.get(ada)))?.customProperties).toEqual({ [rpps]: RPPS });
    expect(await rows()).toMatchObject([{ leadId: ada, value: RPPS, clash: false }]);
  });

  test('turned off, the values are forgotten and may be shared; on again, all are read again', async () => {
    const { create, turn, status, settle, rows } = await setup(true);
    await create('Ada', RPPS);
    await turn(false);
    await expect(turn(true)).rejects.toThrow(/unique_cleanup_running/);
    await settle();
    expect(await rows()).toEqual([]);
    await create('Bob', RPPS);
    await turn(true);
    await settle();
    expect(await status()).toBe('blocked');
  });

  test('a clean-up that starts late leaves the values of the new check', async () => {
    const { t, rpps, create, rows } = await setup(true);
    await create('Ada', RPPS);
    await t.mutation(internal.features.properties.internal.clearUniqueValues, {
      definitionId: rpps,
    });
    expect(await rows()).toHaveLength(1);
  });

  test('only a lead property whose values compare can be one', async () => {
    const { as } = await setup();
    for (const [entityType, type] of [
      ['company', 'text'],
      ['lead', 'boolean'],
    ] as const) {
      await expect(
        as.mutation(api.features.properties.mutations.createDefinition, {
          entityType,
          label: 'X',
          type,
          showInTable: false,
          unique: true,
        }),
      ).rejects.toThrow(/unique_not_supported/);
    }
  });

  test('the REST API answers 409 with the contact that has the value', async () => {
    const { t, as, rpps, create } = await setup(true);
    const ada = await create('Ada', RPPS);
    const { key } = await createKey(as, [...API_SCOPES]);
    const res = await apiCall(t, 'POST', 'contacts', key, {
      firstName: 'Bob',
      lastName: 'Martin',
      email: 'bob@example.com',
      customProperties: { [rpps]: RPPS },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { code: 'unique_value_taken', details: { propertyId: rpps, existingId: ada } },
    });
  });

  test('a workflow or a tracked link leaves a taken value where it is', async () => {
    const { t, rpps, create } = await setup(true);
    await create('Ada', RPPS);
    const bob = await create('Bob');
    const patchTo = (value: string) =>
      t.run(async (ctx) => {
        const lead = await ctx.db.get(bob);
        if (!lead) throw new Error('no lead');
        return await buildLeadTargetPatch(
          ctx,
          lead,
          { kind: 'custom', propertyDefId: rpps },
          value,
        );
      });
    expect(await patchTo(RPPS)).toBeNull();
    expect(await patchTo(OTHER)).not.toBeNull();
  });
});
