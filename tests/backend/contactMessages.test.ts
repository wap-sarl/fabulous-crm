import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import {
  asIdentity,
  brevoConfig,
  createTestConvex,
  recordSmsEvent,
  seedConfig,
  seedEmployee,
} from './helpers';

const ENV = ['DEV_WHITELIST_EMAILS', 'DEV_WHITELIST_PHONES', 'CONVEX_SITE_URL'] as const;
let saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let sent: { url: string; body: Record<string, unknown> }[] = [];
let answer: () => Response;

beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  const mine: typeof sent = [];
  sent = mine;
  answer = () => new Response('{"messageId":"m1"}', { status: 201 });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://api.brevo.com/')) return new Response(null, { status: 503 });
    mine.push({ url, body: JSON.parse(String(init?.body)) });
    return answer();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function setup() {
  const t = createTestConvex();
  await seedConfig(t, brevoConfig());
  const admin = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
  const as = asIdentity(t, admin.identity);
  const createLead = (firstName = 'Jean', phone = '06 12 34 56 78') =>
    as.mutation(api.features.leads.mutations.createLead, {
      firstName,
      lastName: 'Dupont',
      email: `${firstName.toLowerCase()}@example.com`,
      phone,
    });
  const leadId = await createLead();
  const send = (
    channel: 'email' | 'sms',
    message: { subject?: string; body: string; provider?: string; leadId?: Id<'leads'> },
  ) => as.action(api.features.messaging.contact.sendToContact, { leadId, channel, ...message });
  const stop = (recipient = '33612345678', eventAt = 1_000) =>
    recordSmsEvent(t, { recipient, msgStatus: 'unsubscribed', eventAt });
  const isStopped = (id = leadId) =>
    as.query(api.features.messaging.queries.isSmsStopped, { leadId: id });
  const activities = () => t.run((ctx) => ctx.db.query('activities').collect());
  return { t, admin, as, leadId, createLead, send, stop, isStopped, activities };
}

const refused = (code: string) => ({ data: { code } });

describe('a message written from a contact’s page', () => {
  test('an e-mail leaves without marketing consent, its text escaped, and stays as a done activity of its author', async () => {
    const { admin, leadId, send, activities } = await setup();
    await send('email', {
      subject: ' Votre dossier ',
      body: 'Bonjour <b>Jean</b>,\nmerci.\n\nAda',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatchObject({
      to: [{ email: 'jean@example.com' }],
      subject: 'Votre dossier',
    });
    expect(sent[0]!.body.htmlContent).toContain(
      '<p>Bonjour &lt;b&gt;Jean&lt;/b&gt;,<br>merci.</p>\n<p>Ada</p>',
    );
    expect(await activities()).toMatchObject([
      { type: 'email', title: 'Votre dossier', status: 'done', leadId, ownerId: admin.userId },
    ]);
  });

  test('a SMS carries the STOP line; one the provider refuses is told and leaves no activity', async () => {
    const { send, activities } = await setup();
    await send('sms', { body: 'Rendez-vous demain' });
    expect(sent[0]!.body).toMatchObject({
      recipient: '33612345678',
      content: 'Rendez-vous demain\n\nSTOP au [STOP_CODE]',
    });
    expect(await activities()).toMatchObject([{ type: 'sms', description: 'Rendez-vous demain' }]);

    answer = () => new Response('no credits', { status: 402 });
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    await expect(send('sms', { body: 'Encore' })).rejects.toMatchObject(refused('message_refused'));
    logged.mockRestore();
    expect(await activities()).toHaveLength(1);
  });

  test('nothing leaves for an empty message, a contact out of sight, an address outside the whitelist or a provider that is gone', async () => {
    const { t, leadId, send, activities } = await setup();
    await expect(send('email', { body: 'Sans objet' })).rejects.toMatchObject(
      refused('message_empty'),
    );
    await expect(send('sms', { body: 'x'.repeat(1501) })).rejects.toMatchObject(
      refused('message_too_long'),
    );
    await expect(send('sms', { body: 'x', provider: 'smtp' })).rejects.toMatchObject(
      refused('sms_provider_required'),
    );
    process.env.DEV_WHITELIST_PHONES = '+33600000000';
    await expect(send('sms', { body: 'x' })).rejects.toMatchObject(
      refused('phone_not_whitelisted'),
    );
    await t.run((ctx) => ctx.db.patch(leadId, { deletedAt: 1 }));
    await expect(send('sms', { body: 'x' })).rejects.toMatchObject(refused('lead_not_found'));
    await expect(
      t.action(api.features.messaging.contact.sendToContact, {
        leadId,
        channel: 'sms',
        body: 'x',
      }),
    ).rejects.toThrow('Unauthorized');
    expect(sent).toEqual([]);
    expect(await activities()).toEqual([]);
  });
});

describe('a STOP', () => {
  test('without a campaign nor a consent, blocks the SMS of every contact of that number, not the e-mails, once', async () => {
    const { t, leadId, createLead, send, stop, isStopped } = await setup();
    const sharing = await createLead('Marie');
    const other = await createLead('Paul', '06 98 76 54 32');
    await send('sms', { body: 'Bonjour' });
    expect(await isStopped()).toBe(false);
    await stop();
    await stop('33612345678', 2_000);
    for (const id of [leadId, sharing]) {
      expect(await isStopped(id)).toBe(true);
      await expect(send('sms', { body: 'x', leadId: id })).rejects.toMatchObject(
        refused('sms_stopped'),
      );
    }
    expect(await isStopped(other)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query('leadNotes').collect())).toHaveLength(2);
    await send('email', { subject: 'S', body: 'B' });
    expect(sent).toHaveLength(2);
  });

  test('is lifted by a consent given again, and not by a merge', async () => {
    const { as, t, leadId, createLead, send, stop, isStopped } = await setup();
    await stop();
    const fresh = await createLead('Marie', '');
    await as.mutation(api.features.duplicates.mutations.mergeLeads, {
      survivorId: fresh,
      absorbedId: leadId,
      fields: {},
    });
    expect(await isStopped(fresh)).toBe(true);

    await t.run((ctx) =>
      ctx.db.patch(fresh, { marketingConsent: ['sms'], phone: '06 12 34 56 78' }),
    );
    expect(await isStopped(fresh)).toBe(false);
    await send('sms', { body: 'x', leadId: fresh });
    expect(sent).toHaveLength(1);
  });
});
