import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { api } from '../../convex/_generated/api';
import { callActivity } from '../../convex/lib/telephony/calls';
import { asIdentity, createTestConvex, seedConfig, seedEmployee } from './helpers';

const ENV = ['CONVEX_SITE_URL', 'SECRETS_KEY', 'DEV_WHITELIST_PHONES'] as const;
const SITE = 'https://crm-123.convex.site';
const HOOK = `${SITE}/webhooks/telephony/aircall`;
const TOKEN = 'aircall-webhook-token';

let saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
/** Aircall's side: what it received, and its answer to a dial. */
let requests: { method: string; url: string; body: unknown }[] = [];
let dialStatus = 204;

beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  process.env.CONVEX_SITE_URL = SITE;
  process.env.SECRETS_KEY = 'b'.repeat(64);
  dialStatus = 204;
  const mine: typeof requests = [];
  requests = mine;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    // Another file's background work must neither be counted nor reach the network.
    if (!url.startsWith('https://api.aircall.io/')) return new Response(null, { status: 503 });
    const method = init?.method ?? 'GET';
    mine.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('/webhooks?')) {
      return json({ webhooks: [{ webhook_id: 'old-hook', url: HOOK }] });
    }
    if (method === 'POST' && url.endsWith('/webhooks')) {
      return json({ webhook: { webhook_id: 'new-hook', token: TOKEN } }, 201);
    }
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.includes('/users?')) {
      return json({
        users: [
          { id: 6, email: 'someone@example.com' },
          { id: 7, email: 'Agent@Example.com' },
        ],
        meta: { next_page_link: null },
      });
    }
    if (url.endsWith('/users/7')) {
      return json({ user: { id: 7, default_number_id: 42, numbers: [{ id: 41 }, { id: 42 }] } });
    }
    if (url.endsWith('/users/7/calls')) return new Response(null, { status: dialStatus });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function setup(plugins: string[] = ['aircall']) {
  const t = createTestConvex();
  await seedConfig(t, { plugins });
  const emp = await seedEmployee(t, { email: 'agent@example.com', role: 'admin' });
  const as = asIdentity(t, emp.identity);
  const leadId = await as.mutation(api.features.leads.mutations.createLead, {
    firstName: 'Jean',
    lastName: 'Dupont',
    phone: '06 12 34 56 78',
    ownerIds: [emp.userId],
  });
  const calls = () =>
    t.run((ctx) =>
      ctx.db
        .query('activities')
        .withIndex('by_lead', (q) => q.eq('leadId', leadId))
        .collect(),
    );
  const connect = () =>
    as.action(api.features.telephony.actions.connect, {
      plugin: 'aircall',
      credentials: { apiId: ' id-1 ', apiToken: 'secret-token' },
    });
  return { t, emp, as, leadId, calls, connect };
}

const call = {
  id: 4242,
  direction: 'outbound',
  raw_digits: '+33 6 12 34 56 78',
  answered_at: 1_700_000_010,
  ended_at: 1_700_000_135,
  user: { email: 'Agent@Example.com' },
};
const post = (t: ReturnType<typeof createTestConvex>, body: unknown, plugin = 'aircall') =>
  t.fetch(`/webhooks/telephony/${plugin}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('connecting a telephony plugin', () => {
  test('registers the webhook of finished calls in place of an older one to the same address, and keeps credentials and token as ciphertext, never shown', async () => {
    const { t, as, connect } = await setup();
    expect(await as.query(api.features.telephony.queries.dialer, {})).toBeNull();
    await connect();
    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /v1/webhooks',
      'DELETE /v1/webhooks/old-hook',
      'POST /v1/webhooks',
    ]);
    expect(requests[2]?.body).toEqual({
      custom_name: 'Fabulous CRM',
      url: HOOK,
      events: ['call.ended'],
    });
    const stored = await t.run(async (ctx) => (await ctx.db.query('appConfig').first())?.telephony);
    expect(stored?.aircall?.webhookId).toBe('new-hook');
    expect(stored?.aircall?.webhookToken).not.toContain(TOKEN);
    expect(JSON.stringify(stored?.aircall?.credentials)).not.toContain('secret-token');

    const shown = await as.query(api.features.telephony.queries.connection, { plugin: 'aircall' });
    expect(shown.connected).not.toBeNull();
    expect(shown.webhookUrl).toBe(HOOK);
    expect(JSON.stringify(shown)).not.toContain('secret-token');
    expect(await as.query(api.features.telephony.queries.dialer, {})).toEqual({ label: 'Aircall' });
  });

  test('is refused while the plugin is not installed, and its route answers 404', async () => {
    const { t, connect } = await setup([]);
    await expect(connect()).rejects.toThrow(/plugin_not_installed/);
    expect((await post(t, { event: 'call.ended', token: TOKEN, data: call })).status).toBe(404);
  });

  test('uninstalled while connected, its webhook is still answered, so the provider keeps it, but no call is recorded', async () => {
    const { t, as, calls, connect } = await setup();
    await connect();
    await as.mutation(api.features.plugins.mutations.uninstallPlugin, { key: 'aircall' });
    expect((await post(t, { event: 'call.ended', token: TOKEN, data: call })).status).toBe(200);
    expect((await post(t, { event: 'call.ended', token: 'nope', data: call })).status).toBe(401);
    expect(await calls()).toHaveLength(0);
  });

  test('disconnecting removes the webhook at Aircall and hides « Appeler »', async () => {
    const { as, connect } = await setup();
    await connect();
    await as.action(api.features.telephony.actions.disconnect, { plugin: 'aircall' });
    expect(requests.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(requests.at(-1)?.url).toEndWith('/webhooks/new-hook');
    expect(await as.query(api.features.telephony.queries.dialer, {})).toBeNull();
  });
});

describe('the telephony webhook', () => {
  test('refuses a wrong token and records nothing', async () => {
    const { t, calls, connect } = await setup();
    await connect();
    expect((await post(t, { event: 'call.ended', token: 'nope', data: call })).status).toBe(401);
    expect(await calls()).toHaveLength(0);
  });

  test('call.ended becomes one done call on the lead of that number, owned by the same email; a replay adds nothing', async () => {
    const { t, emp, calls, connect } = await setup();
    await connect();
    const event = { resource: 'call', event: 'call.ended', token: TOKEN, data: call };
    expect((await post(t, event)).status).toBe(200);
    expect((await post(t, event)).status).toBe(200);
    const recorded = await calls();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      type: 'call',
      status: 'done',
      title: 'Appel sortant',
      outcome: 'Répondu',
      ownerId: emp.userId,
      telephonyCallId: 'aircall:4242',
      completedAt: call.ended_at * 1000,
    });
    expect(recorded[0]?.description).toContain('2 min 05 s');
  });

  test('a lead whose company is trashed still gets the call, on the lead alone', async () => {
    const { t, as, leadId, calls, connect } = await setup();
    await connect();
    const companyId = await as.mutation(api.features.companies.mutations.createCompany, {
      name: 'Fermée',
    });
    await t.run((ctx) => ctx.db.patch(leadId, { companyId }));
    await as.mutation(api.features.companies.mutations.deleteCompany, { companyId });
    expect((await post(t, { event: 'call.ended', token: TOKEN, data: call })).status).toBe(200);
    const recorded = await calls();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.companyId).toBeUndefined();
  });

  test('a number two contacts share: the outgoing call goes on the one rung through « Appeler »', async () => {
    const { t, emp, as, connect } = await setup();
    await connect();
    const otherId = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Jeanne',
      lastName: 'Martin',
      phone: '+33612345678',
      ownerIds: [emp.userId],
    });
    await as.action(api.features.telephony.actions.dial, { leadId: otherId });
    await post(t, { event: 'call.ended', token: TOKEN, data: call });
    const recorded = await t.run((ctx) =>
      ctx.db
        .query('activities')
        .withIndex('by_telephonyCallId', (q) => q.eq('telephonyCallId', 'aircall:4242'))
        .collect(),
    );
    expect(recorded.map((a) => a.leadId)).toEqual([otherId]);
  });

  test('a number no contact has, or another event, records nothing', async () => {
    const { t, calls, connect } = await setup();
    await connect();
    const unknown = { ...call, id: 1, raw_digits: '+33699999999' };
    await post(t, { event: 'call.ended', token: TOKEN, data: unknown });
    await post(t, { event: 'call.created', token: TOKEN, data: { ...call, id: 2 } });
    expect(await calls()).toHaveLength(0);
  });
});

describe('« Appeler »', () => {
  test('starts the call to the lead’s number, in E.164, from the default line of the Aircall user with the caller’s email', async () => {
    const { as, leadId, connect } = await setup();
    await connect();
    await as.action(api.features.telephony.actions.dial, { leadId });
    const dial = requests.at(-1);
    expect(dial?.url).toBe('https://api.aircall.io/v1/users/7/calls');
    expect(dial?.body).toEqual({ number_id: 42, to: '+33612345678' });
  });

  test('says so when the user is not available in Aircall, and when no telephony is connected', async () => {
    const { as, leadId, connect } = await setup();
    await expect(as.action(api.features.telephony.actions.dial, { leadId })).rejects.toThrow(
      /telephony_not_connected/,
    );
    await connect();
    dialStatus = 405;
    await expect(as.action(api.features.telephony.actions.dial, { leadId })).rejects.toThrow(
      /telephony_user_unavailable/,
    );
  });

  test('rings only the whitelisted numbers when a whitelist is set', async () => {
    const { as, leadId, connect } = await setup();
    await connect();
    process.env.DEV_WHITELIST_PHONES = '+41790000000';
    await expect(as.action(api.features.telephony.actions.dial, { leadId })).rejects.toThrow(
      /phone_not_whitelisted/,
    );
  });
});

describe('callActivity', () => {
  test('an unanswered call is « Pas de réponse », or « Messagerie » when a voicemail was left', () => {
    const missed = { id: '1', direction: 'inbound' as const, voicemail: false };
    expect(callActivity(missed, 'Aircall')).toMatchObject({
      title: 'Appel entrant',
      outcome: 'Pas de réponse',
    });
    expect(callActivity({ ...missed, voicemail: true }, 'Aircall').outcome).toBe('Messagerie');
  });
});
