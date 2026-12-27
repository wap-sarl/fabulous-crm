import { describe, expect, test } from 'bun:test';
import { api } from '../../convex/_generated/api';
import {
  asIdentity,
  clearPresumedConsent,
  createTestConvex,
  seedEmployee,
  setConsentChannels,
} from './helpers';

/** The preference centre writes through `POST /consent/<token>`, unauthenticated on purpose (the token is the secret); an employee records a consent through `updateLeadConsent` only. */
describe('POST /consent/<token>', () => {
  async function setup() {
    process.env.BETTER_AUTH_SECRET = 'test-auth-secret';
    const t = createTestConvex();
    const emp = await seedEmployee(t, { email: 'agent@example.com', role: 'admin' });
    const as = asIdentity(t, emp.identity);
    await as.mutation(api.features.subscriptions.mutations.ensureDefaults, {});
    const [type] = await as.query(api.features.subscriptions.queries.listSubscriptionTypes, {});
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Lea',
      lastName: 'Durand',
      email: 'lea@example.com',
    });
    await clearPresumedConsent(t, leadId);
    const token = (await t.run((ctx) => ctx.db.get(leadId)))?.consentToken ?? '';
    return { t, as, type, leadId, token };
  }
  const post = (t: ReturnType<typeof createTestConvex>, token: string, body: unknown) =>
    t.fetch(`/consent/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  test('a valid token saves the choice, its source and its time, and the channel the type needs', async () => {
    const { t, type, leadId, token } = await setup();
    const response = await post(t, token, { types: { [type._id]: true } });
    expect(response.status).toBe(200);
    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.marketingConsent).toEqual(['email']);
    expect(lead?.subscriptions).toMatchObject([{ typeId: type._id, status: 'in' }]);
    expect(lead?.consentSource).toBe('preference_center');
    expect(lead?.consentUpdatedAt).toBeGreaterThan(0);
  });

  test('an unknown token is refused without writing anything', async () => {
    const { t } = await setup();
    const response = await post(t, 'deadbeefdeadbeefdeadbeefdeadbeef', { unsubscribeAll: true });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: 'invalid_token' });
    expect(await t.run((ctx) => ctx.db.query('consentEvents').collect())).toEqual([]);
  });

  test('a soft-deleted lead token behaves like an invalid token', async () => {
    const { t, as, leadId, token } = await setup();
    await as.mutation(api.features.leads.mutations.deleteLead, { leadId });
    expect((await post(t, token, { unsubscribeAll: true })).status).toBe(404);
  });

  test('« tout désinscrire » leaves an empty consent array', async () => {
    const { t, type, leadId, token } = await setup();
    await post(t, token, { types: { [type._id]: true } });
    await post(t, token, { unsubscribeAll: true });
    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.marketingConsent).toEqual([]);
    expect(lead?.subscriptions?.map((s) => s.status)).toEqual(['out', 'out', 'out']);
  });
});

describe('updateLeadConsent', () => {
  async function setup() {
    const t = createTestConvex();
    const emp = await seedEmployee(t, { email: 'agent@example.com', role: 'admin' });
    const as = asIdentity(t, emp.identity);
    await as.mutation(api.features.subscriptions.mutations.ensureDefaults, {});
    const [type] = await as.query(api.features.subscriptions.queries.listSubscriptionTypes, {});
    const leadId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Lea',
      lastName: 'Durand',
    });
    await clearPresumedConsent(t, leadId);
    const update = api.features.consent.mutations.updateLeadConsent;
    const lead = () => t.run((ctx) => ctx.db.get(leadId));
    const events = () => t.run((ctx) => ctx.db.query('consentEvents').collect());
    return { t, as, type, leadId, update, lead, events };
  }

  test('a grant is refused without a note, and kept with its author and note', async () => {
    const { as, type, leadId, update, lead, events } = await setup();
    const grant = {
      leadId,
      channels: [{ channel: 'email' as const, status: 'in' as const }],
      types: [{ typeId: type._id, status: 'in' as const }],
    };
    await expect(as.mutation(update, { ...grant, note: '  ' })).rejects.toMatchObject({
      data: { code: 'consent_note_required' },
    });
    await expect(as.mutation(update, { ...grant, note: 'x'.repeat(501) })).rejects.toMatchObject({
      data: { code: 'consent_note_too_long' },
    });
    expect(await events()).toEqual([]);

    await as.mutation(update, { ...grant, note: ' Accord par téléphone ' });
    const saved = await lead();
    expect(saved?.marketingConsent).toEqual(['email']);
    expect(saved?.consentSource).toBe('crm');
    expect(saved?.subscriptions).toMatchObject([{ typeId: type._id, status: 'in' }]);
    const rows = await events();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ source: 'crm', note: 'Accord par téléphone' });
      expect(row.userId).toBeDefined();
    }
    const { page } = await as.query(api.features.timeline.queries.listLeadTimeline, {
      leadId,
      kinds: ['consent'],
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page[0]).toMatchObject({ note: 'Accord par téléphone', userName: expect.any(String) });
  });

  test('a withdrawal needs no note and leaves the other channels as they stand now', async () => {
    const { t, as, type, leadId, update, lead } = await setup();
    await setConsentChannels(t, leadId, ['email', 'sms']);
    await as.mutation(update, {
      leadId,
      channels: [{ channel: 'email', status: 'out' }],
      types: [],
    });
    const saved = await lead();
    expect(saved?.marketingConsent).toEqual(['sms']);
    expect(saved?.subscriptions?.find((s) => s.typeId === type._id)?.status).toBe('out');
  });

  test('a deleted contact and an anonymous caller are refused', async () => {
    const { t, as, leadId, update } = await setup();
    const args = { leadId, channels: [], types: [] };
    await expect(t.mutation(update, args)).rejects.toThrow();
    await as.mutation(api.features.leads.mutations.deleteLead, { leadId });
    await expect(as.mutation(update, args)).rejects.toMatchObject({
      data: { code: 'lead_not_found' },
    });
  });
});
