import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import { PRODUCT_NAME } from '../../src/lib/brand';
import {
  pickProvider,
  requireProvider,
  resolveEmailProvider,
  resolveSmsProvider,
} from '../../convex/lib/messaging/providers';
import {
  asIdentity,
  brevoConfig,
  createTestConvex,
  runAfter,
  runDue,
  seedConfig,
  seedEmployee,
  seedLead,
  type T,
  WEBHOOK_TOKEN,
} from './helpers';

const ENV = ['CONVEX_SITE_URL', 'SECRETS_KEY', 'EMAIL_SENDER_NAME', 'EMAIL_SENDER_EMAIL'] as const;
const SITE = 'https://crm-123.convex.site';
const HOOK = `${SITE}/webhooks/messaging/brevo`;
const API = 'https://api.brevo.com/v3';

type Hook = { id: number; url: string; type: string; channel?: string; headers?: unknown };

let saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
/** Brevo's side: the webhooks the account holds, every request, and what it refuses. */
let hooks: Hook[] = [];
let requests: { call: string; apiKey: string | null; body?: Record<string, unknown> }[] = [];
let down: { status: number; body: unknown } | null = null;
/** A key without the right to delete webhooks. */
let cannotDelete = false;
let history: { events: unknown[] } = { events: [] };

beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  process.env.CONVEX_SITE_URL = SITE;
  process.env.SECRETS_KEY = 'a'.repeat(64);
  hooks = [];
  down = null;
  cannotDelete = false;
  history = { events: [] };
  const mine: typeof requests = [];
  requests = mine;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    // Another file's background work must neither be counted nor reach the network.
    if (!url.startsWith(API)) return new Response(null, { status: 503 });
    const method = init?.method ?? 'GET';
    const path = url.slice(API.length);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    mine.push({
      call: `${method} ${path}`,
      apiKey: new Headers(init?.headers).get('api-key'),
      body,
    });
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (down) return json(down.body, down.status);
    const id = Number(path.split('/')[2]);
    if (path.startsWith('/webhooks') && method === 'GET') {
      const query = new URL(url).searchParams;
      const found = hooks.filter(
        (h) => h.type === query.get('type') && (h.channel ?? null) === query.get('channel'),
      );
      // Brevo answers an error, not an empty list, when there is no webhook.
      return found.length ? json({ webhooks: found }) : json({ code: 'document_not_found' }, 404);
    }
    if (path === '/webhooks' && method === 'POST') {
      const created = { ...body, id: 100 + mine.length };
      hooks.push(created);
      return json({ id: created.id }, 201);
    }
    if (method === 'PUT') {
      hooks = hooks.map((h) => (h.id === id ? { ...h, ...body } : h));
      return new Response(null, { status: 204 });
    }
    if (method === 'DELETE') {
      if (cannotDelete) return json({ code: 'permission_denied' }, 403);
      hooks = hooks.filter((h) => h.id !== id);
      return new Response(null, { status: 204 });
    }
    if (path.startsWith('/smtp/statistics/events')) return json(history);
    return json({ messageId: 'm1' }, 201);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const actions = api.features.messaging.actions;
const stored = (t: T) => t.run(async (ctx) => (await ctx.db.query('appConfig').first())!);
const urls = () => hooks.map((h) => `${h.type} ${h.channel ?? 'email'} ${h.url}`).sort();
const OURS = [
  `marketing sms ${HOOK}/sms`,
  `transactional email ${HOOK}/email`,
  `transactional sms ${HOOK}/sms`,
];

async function setup(plugins = ['brevo']) {
  const t = createTestConvex();
  await seedConfig(t, { plugins });
  const admin = await seedEmployee(t, {
    email: 'admin@example.com',
    role: 'admin',
  });
  const member = await seedEmployee(t, { email: 'member@example.com', role: 'member' });
  const as = asIdentity(t, admin.identity);
  const connect = (credentials: Record<string, string> = { apiKey: ' key-1 ', smsSender: 'WAP' }) =>
    as.action(actions.connect, { plugin: 'brevo', credentials });
  return { t, admin, as, asMember: asIdentity(t, member.identity), connect };
}

describe('connecting a messaging plugin', () => {
  test('creates its webhooks with a token of their own in a header, and keeps the secrets as ciphertext, never shown', async () => {
    const { t, as, connect } = await setup();
    hooks = [{ id: 3, url: 'https://other.example.com/hook', type: 'transactional' }];
    await connect();

    expect(urls()).toEqual([...OURS, 'transactional email https://other.example.com/hook'].sort());
    expect(new Set(requests.map((r) => r.apiKey))).toEqual(new Set(['key-1']));
    const events = requests.find((r) => r.call === 'POST /webhooks')?.body?.events;
    expect(events).toContain('opened');
    // `opened` already reports the first open.
    expect(events).not.toContain('uniqueOpened');
    const sent = hooks.find((h) => h.url === `${HOOK}/email`)?.headers as { value: string }[];
    const token = sent[0]!.value;
    expect(sent).toEqual([{ key: 'x-webhook-secret', value: token }] as never);

    const kept = (await stored(t)).messaging!.brevo!;
    expect(JSON.stringify(kept)).not.toContain('key-1');
    expect(JSON.stringify(kept)).not.toContain(token);
    const shown = await as.query(api.features.messaging.queries.connection, { plugin: 'brevo' });
    expect(shown.connected).not.toBeNull();
    expect(shown.fields.map((f) => [f.key, f.value])).toEqual([
      ['apiKey', ''],
      ['smsSender', 'WAP'],
    ]);
    // The token Brevo was given opens the route.
    const call = (secret: string) =>
      t.fetch('/webhooks/messaging/brevo/email', {
        method: 'POST',
        body: '{}',
        headers: { 'x-webhook-secret': secret },
      });
    expect((await call(token)).status).toBe(200);
    expect((await call('other')).status).toBe(401);
  });

  test('takes over a webhook left at the same address, and removes those from before the plugin', async () => {
    const { connect } = await setup();
    hooks = [
      { id: 1, url: `${HOOK}/email`, type: 'transactional' },
      { id: 2, url: `${SITE}/webhooks/brevo/email`, type: 'transactional' },
      { id: 3, url: `${SITE}/webhooks/brevo/sms`, type: 'marketing', channel: 'sms' },
      { id: 4, url: 'https://crm-456.convex.site/webhooks/brevo/email', type: 'transactional' },
    ];
    await connect();
    expect(urls()).toEqual(
      [...OURS, 'transactional email https://crm-456.convex.site/webhooks/brevo/email'].sort(),
    );
    expect(hooks.find((h) => h.url === `${HOOK}/email`)?.id).toBe(1);
  });

  test('a key that may not delete webhooks connects all the same, the old ones staying behind', async () => {
    const { t, connect } = await setup();
    const old = { id: 2, url: `${SITE}/webhooks/brevo/email`, type: 'transactional' };
    hooks = [old];
    cannotDelete = true;
    await connect();
    expect(urls()).toEqual([...OURS, `transactional email ${old.url}`].sort());
    expect((await stored(t)).messaging?.brevo).toBeDefined();
  });

  test('refuses credentials the provider refuses, a field missing or too long, a second connection, a plugin not installed, and keeps nothing', async () => {
    const { t, connect } = await setup();
    await expect(connect({ apiKey: ' ' })).rejects.toMatchObject({
      data: { code: 'messaging_field_missing' },
    });
    await expect(connect({ apiKey: 'k', smsSender: 'x'.repeat(12) })).rejects.toMatchObject({
      data: { code: 'messaging_field_too_long' },
    });
    expect(requests).toEqual([]);
    down = { status: 401, body: { code: 'unauthorized' } };
    await expect(connect()).rejects.toMatchObject({
      data: { code: 'messaging_credentials_invalid' },
    });
    down = { status: 500, body: { code: 'oops' } };
    await expect(connect()).rejects.toThrow('Brevo GET /webhooks a échoué : {"code":"oops"}');
    expect((await stored(t)).messaging).toBeUndefined();

    down = null;
    await connect();
    await expect(connect()).rejects.toMatchObject({
      data: { code: 'messaging_already_connected' },
    });
    const { connect: other } = await setup([]);
    await expect(other()).rejects.toMatchObject({ data: { code: 'plugin_not_installed' } });
  });

  test('is for the settings right only', async () => {
    const { t, asMember, connect } = await setup();
    await connect();
    const before = (await stored(t)).messaging;
    requests.length = 0;
    const plugin = 'brevo';
    await expect(
      asMember.action(actions.connect, { plugin, credentials: { apiKey: 'k' } }),
    ).rejects.toThrow('Unauthorized');
    await expect(
      asMember.action(actions.updateFields, { plugin, values: { smsSender: 'X' } }),
    ).rejects.toThrow('Unauthorized');
    await expect(asMember.action(actions.disconnect, { plugin })).rejects.toThrow('Unauthorized');
    await expect(
      asMember.query(api.features.messaging.queries.connection, { plugin }),
    ).rejects.toThrow('Unauthorized');
    expect(requests).toEqual([]);
    expect((await stored(t)).messaging).toEqual(before!);
  });

  test('from the command line, it installs the plugin first', async () => {
    const { t } = await setup([]);
    await t.action(internal.features.messaging.actions.connectFromCli, {
      plugin: 'brevo',
      credentials: { apiKey: 'key-cli' },
    });
    const cfg = await stored(t);
    expect(cfg.plugins).toEqual(['brevo']);
    expect((await resolveEmailProvider(cfg))?.key).toBe('brevo');
    expect(urls()).toEqual(OURS);
  });
});

describe('a connected messaging plugin', () => {
  test('changes what is no secret without touching the webhooks or the credentials', async () => {
    const { t, as, connect } = await setup();
    await connect();
    const before = (await stored(t)).messaging!.brevo!;
    requests.length = 0;
    // A secret sent along is dropped: it changes with a new connection only.
    await as.action(actions.updateFields, {
      plugin: 'brevo',
      values: { smsSender: 'ACME', apiKey: 'other' },
    });
    const after = (await stored(t)).messaging!.brevo!;
    expect(after.credentials).toEqual({ ...before.credentials, smsSender: 'ACME' });
    expect(after.webhookToken).toBe(before.webhookToken);
    expect(requests).toEqual([]);
  });

  test('disconnected, its webhooks go and its credentials are forgotten, even when the provider cannot be reached', async () => {
    const { t, as, connect } = await setup();
    await connect();
    hooks.push({ id: 9, url: `${HOOK}-other/email`, type: 'transactional' });
    await as.action(actions.disconnect, { plugin: 'brevo' });
    expect(hooks.map((h) => h.id)).toEqual([9]);
    expect((await stored(t)).messaging).toEqual({});

    await connect();
    down = { status: 500, body: {} };
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    await as.action(actions.disconnect, { plugin: 'brevo' });
    logged.mockRestore();
    expect((await stored(t)).messaging).toEqual({});
  });

  test('uninstalled, its webhooks go and it sends nothing; installed again, they come back with the connection kept', async () => {
    const { t, as, connect } = await setup();
    await connect();
    await as.mutation(api.features.plugins.mutations.uninstallPlugin, { key: 'brevo' });
    await runDue(t);
    expect(hooks).toEqual([]);
    expect(pickProvider(await stored(t), 'email')).toBeNull();
    expect(pickProvider(await stored(t), 'sms')).toBeNull();

    await as.mutation(api.features.plugins.mutations.installPlugin, { key: 'brevo' });
    await runDue(t);
    expect(urls()).toEqual(OURS);
    expect(pickProvider(await stored(t), 'sms')?.key).toBe('brevo');
  });
});

describe('the provider a send goes through', () => {
  const smtp = { smtpHost: 'smtp.example.com', smtpUser: 'u', smtpPass: 'p' };
  const base = { organizationName: 'WAP', senderEmail: 'from@crm.local', senderName: 'CRM' };

  test('the default of the settings, else the first that can send; one that was chosen is that one or none', () => {
    const both = { ...base, ...brevoConfig(), email: smtp };
    expect(pickProvider(both, 'email')?.key).toBe('brevo');
    expect(pickProvider({ ...both, email: { ...smtp, provider: 'smtp' } }, 'email')?.key).toBe(
      'smtp',
    );
    expect(pickProvider(both, 'email', 'smtp')?.key).toBe('smtp');
    // A default that can no longer send gives way; a choice does not.
    const smtpOnly = { ...both, plugins: [], email: { ...smtp, provider: 'brevo' } };
    expect(pickProvider(smtpOnly, 'email')?.key).toBe('smtp');
    expect(pickProvider(smtpOnly, 'email', 'brevo')).toBeNull();
    expect(() => requireProvider(smtpOnly, 'email', 'brevo')).toThrow('brevo');
    expect(pickProvider(both, 'sms', 'smtp')).toBeNull();
    expect(pickProvider(null, 'email')).toBeNull();
  });

  test('SMTP comes with its defaults, a plugin with its credentials in clear and its own webhook address', async () => {
    expect(await resolveEmailProvider({ ...base, email: smtp })).toEqual({
      key: 'smtp',
      smtp: { host: 'smtp.example.com', port: 587, secure: false, user: 'u', pass: 'p' },
      sender: { name: 'CRM', email: 'from@crm.local' },
    });
    expect(await resolveSmsProvider({ ...base, ...brevoConfig('k', 'WAP') })).toMatchObject({
      key: 'brevo',
      connection: {
        credentials: { apiKey: 'k', smsSender: 'WAP' },
        webhookUrl: HOOK,
        webhookToken: WEBHOOK_TOKEN,
      },
    });
  });

  test('the sender is named by the settings, else by the environment, else after the organisation, else after the product', async () => {
    const nameOf = async (senderName: string, organizationName = 'WAP') =>
      (await resolveEmailProvider({ ...base, senderName, organizationName, email: smtp }))?.sender
        .name;
    delete process.env.EMAIL_SENDER_NAME;
    expect(await nameOf('', '')).toBe(PRODUCT_NAME);
    expect(await nameOf('')).toBe('WAP');
    process.env.EMAIL_SENDER_NAME = 'Clinique Nord';
    expect(await nameOf('')).toBe('Clinique Nord');
    expect(await nameOf('Acme')).toBe('Acme');
  });

  test('a blank sender name counts as missing, wherever it comes from', async () => {
    const nameOf = async (senderName: string, organizationName = 'WAP') =>
      (await resolveEmailProvider({ ...base, senderName, organizationName, email: smtp }))?.sender
        .name;
    process.env.EMAIL_SENDER_NAME = ' ';
    expect(await nameOf('  ', ' ')).toBe(PRODUCT_NAME);
    expect(await nameOf('  ')).toBe('WAP');
    process.env.EMAIL_SENDER_NAME = ' Clinique Nord ';
    expect(await nameOf('  ')).toBe('Clinique Nord');
    expect(await nameOf(' Acme ')).toBe('Acme');
  });

  test('the sender writes from the address of the settings, else from the environment’s, else from a placeholder', async () => {
    const addressOf = async (senderEmail: string) =>
      (await resolveEmailProvider({ ...base, senderEmail, email: smtp }))?.sender.email;
    delete process.env.EMAIL_SENDER_EMAIL;
    expect(await addressOf('')).toBe('noreply@example.com');
    process.env.EMAIL_SENDER_EMAIL = 'env@crm.local';
    expect(await addressOf('')).toBe('env@crm.local');
    expect(await addressOf('from@crm.local')).toBe('from@crm.local');
  });

  test('a campaign keeps the one it was created with, whatever the default becomes, and is not resent once it is gone', async () => {
    const { t, as, connect } = await setup();
    await connect();
    await seedLead(t, { email: 'ada@example.com', marketingConsent: ['email'] });
    const create = (provider?: string) =>
      as.mutation(api.features.campaigns.mutations.createCampaign, {
        name: 'Relance',
        channel: 'email',
        filter: {},
        messageType: 'transactional',
        subject: 'Objet',
        htmlBody: '<p>Bonjour</p>',
        provider,
      });
    await expect(create('smtp')).rejects.toMatchObject({
      data: { code: 'email_provider_required' },
    });
    const campaignId = await create();
    const read = () => t.run((ctx) => ctx.db.get(campaignId));
    expect((await read())?.provider).toBe('brevo');

    await seedConfig(t, {
      email: { provider: 'smtp', smtpHost: 'smtp.example.com', smtpPort: 587 },
    });
    await runDue(t);
    // The call that finds nothing left to send closes the campaign.
    await runAfter(t, 60_000);
    expect(requests.some((r) => r.call === 'POST /smtp/email')).toBe(true);
    expect((await read())?.status).toBe('sent');
    const [send] = await t.run((ctx) => ctx.db.query('campaignSends').collect());
    expect(send?.providerMessageId).toBe('brevo:m1');

    await seedConfig(t, { plugins: [] });
    await expect(
      as.mutation(api.features.campaigns.mutations.resendAllCampaignSends, { campaignId }),
    ).rejects.toMatchObject({ data: { code: 'email_provider_required' } });
  });
});

const insertCampaign = (t: T, patch: Partial<Doc<'campaigns'>> = {}) =>
  t.run((ctx) =>
    ctx.db.insert('campaigns', {
      name: 'Relance',
      status: 'sent',
      channel: 'email',
      totalCount: 1,
      sentCount: 1,
      failedCount: 0,
      updatedAt: 0,
      ...patch,
    }),
  );
const insertSend = (t: T, leadId: Id<'leads'>, patch: Partial<Doc<'campaignSends'>>) =>
  t.run(async (ctx) => {
    const campaign = (await ctx.db.query('campaigns').first())!;
    return await ctx.db.insert('campaignSends', {
      campaignId: campaign._id,
      leadId,
      email: 'mail@example.com',
      params: {},
      status: 'sent',
      ...patch,
    });
  });

describe('the backfill of e-mail events', () => {
  test('reads the statistics names, writes the known events once, and refuses a span out of bounds', async () => {
    const { t, connect } = await setup();
    const backfill = (days: number) =>
      t.action(internal.features.messaging.actions.backfillEmailEvents, { plugin: 'brevo', days });
    await expect(backfill(2)).rejects.toMatchObject({ data: { code: 'messaging_not_connected' } });
    await connect();
    await insertCampaign(t);
    const sendId = await insertSend(t, await seedLead(t, {}), { providerMessageId: 'brevo:msg' });
    await expect(backfill(0)).rejects.toThrow('days');
    await expect(backfill(91)).rejects.toThrow('days');

    const event = (name: string, hour: string) => ({
      event: name,
      messageId: 'msg',
      date: `2026-10-15T${hour}:00:00Z`,
    });
    history = {
      events: [event('clicks', '10'), event('hardBounces', '11'), event('requests', '09')],
    };
    expect(await backfill(2)).toEqual({ recorded: 2, skipped: 1, more: false });
    expect(requests.at(-1)?.call).toBe(
      'GET /smtp/statistics/events?days=2&limit=1000&offset=0&sort=asc',
    );
    // Run again: the same events are replays, nothing is written twice.
    await backfill(2);
    const events = await t.run((ctx) => ctx.db.query('campaignEvents').collect());
    expect(events.map((e) => e.type).sort()).toEqual(['clicked', 'hard_bounce']);
    expect((await t.run((ctx) => ctx.db.get(sendId)))?.clickedAt).toBe(
      Date.parse('2026-10-15T10:00:00Z'),
    );
  });
});

describe('the upgrade from Brevo in the core', () => {
  test('forgets the old credentials, names the provider of each campaign, and events still find the sends already gone', async () => {
    const { t } = await setup();
    await seedConfig(t, {
      email: {
        provider: 'brevo',
        brevoApiKey: 'old',
        brevoWebhookSecret: 'old',
        brevoSmsSender: 'WAP',
        smtpHost: 'smtp.example.com',
      },
    });
    const template = await insertCampaign(t, { emailProvider: 'brevo', brevoTemplateId: 42 });
    const relay = await insertCampaign(t, { emailProvider: 'smtp' });
    const sms = await insertCampaign(t, { channel: 'sms' });
    const sendId = await insertSend(t, await seedLead(t, {}), { brevoMessageId: '<m@x>' });

    for (let run = 0; run < 2; run++) {
      await t.mutation(internal.migrations.dropLegacySendingConfig, {});
      await t.mutation(internal.migrations.moveCampaignProviders, {});
      await t.mutation(internal.migrations.moveSendMessageIds, {});
    }

    const cfg = await stored(t);
    expect(cfg.email).toEqual({ provider: 'brevo', smtpHost: 'smtp.example.com' });
    const read = (id: Id<'campaigns'>) => t.run((ctx) => ctx.db.get(id));
    const moved = await read(template);
    expect(moved).toMatchObject({ provider: 'brevo', providerTemplateId: '42' });
    expect(moved).not.toHaveProperty('emailProvider');
    expect(moved).not.toHaveProperty('brevoTemplateId');
    expect((await read(relay))?.provider).toBe('smtp');
    expect((await read(sms))?.provider).toBe('brevo');

    await seedConfig(t, brevoConfig());
    await t.fetch('/webhooks/messaging/brevo/email', {
      method: 'POST',
      headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
      body: JSON.stringify({ event: 'opened', 'message-id': '<m@x>', ts_epoch: 5_000 }),
    });
    const send = await t.run((ctx) => ctx.db.get(sendId));
    expect(send).toMatchObject({ providerMessageId: 'brevo:<m@x>', openedAt: 5_000 });
    expect(send).not.toHaveProperty('brevoMessageId');
  });
});
