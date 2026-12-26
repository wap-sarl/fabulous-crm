import { describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import { sha256Base64Url } from '../../convex/lib/security/crypto';
import type { Id } from '../../convex/_generated/dataModel';
import {
  asIdentity,
  createTestConvex,
  seedEmployee,
  setConsentChannels,
  type SeededEmployee,
  type T,
  seedBrevo,
  seedConfig,
  WEBHOOK_TOKEN,
} from './helpers';

/** Materialize the sends of a freshly created campaign (single prep batch). */
async function prepareCampaign(t: T, campaignId: Id<'campaigns'>) {
  await t.mutation(internal.features.campaigns.internal.prepareCampaignBatch, {
    campaignId,
    filter: {},
  });
}

async function setup(): Promise<{ t: T; emp: SeededEmployee }> {
  const t = createTestConvex();
  await seedBrevo(t);
  const emp = await seedEmployee(t, { email: 'agent@example.com' });
  return { t, emp };
}

/** Email campaign + one sent row correlated by providerMessageId. */
async function seedEmailSend(
  t: T,
  emp: SeededEmployee,
  providerMessageId: string,
): Promise<{ leadId: Id<'leads'>; sendId: Id<'campaignSends'> }> {
  const as = asIdentity(t, emp.identity);
  const leadId = await as.mutation(api.features.leads.mutations.createLead, {
    firstName: 'Mail',
    lastName: 'Lead',
    email: 'mail@example.com',
  });
  const campaignId = await as.mutation(api.features.campaigns.mutations.createCampaign, {
    name: 'Webhook email',
    channel: 'email',
    messageType: 'transactional',
    filter: {},
    subject: 'Test',
    htmlBody: '<p>x</p>',
  });
  await prepareCampaign(t, campaignId);
  const sendId = await t.run(async (ctx) => {
    const send = (await ctx.db.query('campaignSends').collect())[0];
    await ctx.db.patch(send._id, { providerMessageId: `brevo:${providerMessageId}` });
    return send._id;
  });
  return { leadId, sendId };
}

/** SMS campaign + one sent row for a lead with a phone (smsRecipient stamped). */
async function seedSmsSend(t: T, emp: SeededEmployee): Promise<{ leadId: Id<'leads'> }> {
  const as = asIdentity(t, emp.identity);
  const leadId = await as.mutation(api.features.leads.mutations.createLead, {
    firstName: 'Sms',
    lastName: 'Lead',
    email: 'sms@example.com',
    phone: '+33612345678',
  });
  // The STOP path only revokes consent the lead actually holds.
  await setConsentChannels(t, leadId, ['email', 'sms']);
  const campaignId = await as.mutation(api.features.campaigns.mutations.createCampaign, {
    name: 'Webhook sms',
    channel: 'sms',
    filter: {},
    smsBody: 'Bonjour',
  });
  await prepareCampaign(t, campaignId);
  return { leadId };
}

describe('webhook authentication', () => {
  const PATHS = ['/webhooks/messaging/brevo/sms', '/webhooks/messaging/brevo/email'];
  const call = (t: T, path: string, secret?: string) =>
    t.fetch(path, {
      method: 'POST',
      body: '{}',
      headers: secret ? { 'x-webhook-secret': secret } : {},
    });

  test('both addresses take the token in the header, and refuse a missing or wrong one', async () => {
    const { t } = await setup();
    for (const path of PATHS) {
      expect((await call(t, path)).status).toBe(401);
      expect((await call(t, `${path}?secret=wrong`)).status).toBe(401);
      expect((await call(t, path, 'wrong')).status).toBe(401);
      // The token is never read from an address, where logs keep it.
      expect((await call(t, `${path}?secret=${WEBHOOK_TOKEN}`)).status).toBe(401);
      expect((await call(t, path, WEBHOOK_TOKEN)).status).toBe(200);
    }
  });

  test('the address given with each SMS carries a secret of its own, good for SMS only', async () => {
    const { t } = await setup();
    const secret = await sha256Base64Url(`sms:${WEBHOOK_TOKEN}`);
    expect((await call(t, `${PATHS[0]}?secret=${secret}`)).status).toBe(200);
    expect((await call(t, `${PATHS[1]}?secret=${secret}`)).status).toBe(401);
    expect((await call(t, PATHS[0]!, secret)).status).toBe(401);
  });

  test('nothing answers once the plugin is uninstalled or disconnected, nor for an unknown one, nor at the old addresses', async () => {
    const { t } = await setup();
    expect((await call(t, '/webhooks/messaging/unknown/sms', WEBHOOK_TOKEN)).status).toBe(404);
    expect((await call(t, '/webhooks/messaging/slack', WEBHOOK_TOKEN)).status).toBe(404);
    expect((await call(t, '/webhooks/brevo/sms', WEBHOOK_TOKEN)).status).toBe(404);
    await seedConfig(t, { plugins: [] });
    expect((await call(t, PATHS[0]!, WEBHOOK_TOKEN)).status).toBe(404);
    await seedConfig(t, { plugins: ['brevo'], messaging: {} });
    expect((await call(t, PATHS[0]!, WEBHOOK_TOKEN)).status).toBe(404);
  });
});

describe('email events', () => {
  test('records the event, deduplicates replays, keeps genuine repeats', async () => {
    const { t, emp } = await setup();
    await seedEmailSend(t, emp, 'msg-1');

    const post = (body: unknown) =>
      t.fetch('/webhooks/messaging/brevo/email', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify(body),
      });

    const event = { event: 'delivered', 'message-id': 'msg-1', ts_epoch: 1_000_000 };
    expect((await post(event)).status).toBe(200);
    expect((await post(event)).status).toBe(200); // Brevo retry: same timestamp
    await post({ ...event, ts_epoch: 2_000_000 }); // genuine repeat: new timestamp

    const events = await t.run((ctx) => ctx.db.query('campaignEvents').collect());
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.eventAt).sort()).toEqual([1_000_000, 2_000_000]);
  });

  test('stamps openedAt on the send, first event only', async () => {
    const { t, emp } = await setup();
    const { sendId } = await seedEmailSend(t, emp, 'msg-2');

    const open = (ts: number) =>
      t.fetch('/webhooks/messaging/brevo/email', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify({ event: 'opened', 'message-id': 'msg-2', ts_epoch: ts }),
      });
    await open(5_000);
    await open(9_000);

    const send = await t.run((ctx) => ctx.db.get(sendId));
    expect(send?.openedAt).toBe(5_000);
  });

  test('opens and clicks stamp the lead behavioural signals, replays do not', async () => {
    const { t, emp } = await setup();
    const { leadId } = await seedEmailSend(t, emp, 'msg-sig');

    const post = (event: string, ts: number) =>
      t.fetch('/webhooks/messaging/brevo/email', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify({ event, 'message-id': 'msg-sig', ts_epoch: ts }),
      });
    await post('opened', 5_000);
    await post('opened', 5_000); // Brevo retry: no double count
    await post('opened', 9_000);
    await post('opened', 7_000); // out of order: counted, but the last-open stamp stays put
    await post('click', 8_000);

    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.emailOpenCount).toBe(3);
    expect(lead?.lastEmailOpenAt).toBe(9_000);
    expect(lead?.emailClickCount).toBe(1);
    expect(lead?.lastEmailClickAt).toBe(8_000);
    expect(lead?.lastActivityAt).toBe(9_000);
  });

  test("a click on the consent link is a click; Brevo's own unsubscribe event stamps the send", async () => {
    const { t, emp } = await setup();
    const { sendId } = await seedEmailSend(t, emp, 'msg-unsub');
    const post = (body: unknown) =>
      t.fetch('/webhooks/messaging/brevo/email', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify(body),
      });
    await post({
      event: 'click',
      'message-id': 'msg-unsub',
      ts_epoch: 1_700_000_000,
      link: 'https://crm.example.com/consent/abc',
    });
    await post({ event: 'unsubscribed', 'message-id': 'msg-unsub', ts_epoch: 1_700_000_500 });
    const events = await t.run((ctx) => ctx.db.query('campaignEvents').collect());
    expect(events.map((e) => e.type).sort()).toEqual(['clicked', 'unsubscribed']);
    const send = await t.run((ctx) => ctx.db.get(sendId));
    expect(send?.clickedAt).toBe(1_700_000_000);
    expect(send?.unsubscribedAt).toBe(1_700_000_500);
  });

  test("Brevo's unsubscribe revokes the email consent, keeps other channels, leaves a system note; a replay changes nothing", async () => {
    const { t, emp } = await setup();
    const { leadId } = await seedEmailSend(t, emp, 'msg-optout');
    await setConsentChannels(t, leadId, ['email', 'sms']);
    const unsubscribe = () =>
      t.fetch('/webhooks/messaging/brevo/email', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify({
          event: 'unsubscribed',
          'message-id': 'msg-optout',
          ts_epoch: 1_700_000_500,
        }),
      });
    expect((await unsubscribe()).status).toBe(200);
    await unsubscribe(); // Brevo retry

    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.marketingConsent).toEqual(['sms']);
    expect(lead?.consentSource).toBe('email_unsubscribe');

    const notes = await t.run((ctx) => ctx.db.query('leadNotes').collect());
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toContain('Désinscription email');
    expect(notes[0].createdBy).toBeUndefined();

    const audits = await t.run(async (ctx) =>
      (await ctx.db.query('auditLogs').collect()).filter(
        (a) => (a.metadata as { source?: string } | undefined)?.source === 'email_unsubscribe',
      ),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.metadata).toEqual({
      source: 'email_unsubscribe',
      changes: { marketingConsent: { old: ['email', 'sms'], new: ['sms'] } },
    });
    const timeline = await asIdentity(t, emp.identity).query(
      api.features.timeline.queries.listLeadTimeline,
      { leadId, kinds: ['audit'], paginationOpts: { numItems: 20, cursor: null } },
    );
    const signed = timeline.page.flatMap((e) => (e.kind === 'audit' ? [e.userName] : []));
    expect(signed).toContain('Désinscription email');
  });

  test('an unknown message id is acknowledged without writing', async () => {
    const { t } = await setup();
    const res = await t.fetch('/webhooks/messaging/brevo/email', {
      method: 'POST',
      headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
      body: JSON.stringify({ event: 'delivered', 'message-id': 'unknown', ts_epoch: 1 }),
    });
    expect(res.status).toBe(200);
    expect(await t.run((ctx) => ctx.db.query('campaignEvents').collect())).toHaveLength(0);
  });
});

describe('SMS STOP', () => {
  test('revokes the SMS consent, keeps other channels, leaves a system note', async () => {
    const { t, emp } = await setup();
    const { leadId } = await seedSmsSend(t, emp);

    const res = await t.fetch('/webhooks/messaging/brevo/sms', {
      method: 'POST',
      headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
      body: JSON.stringify({
        msg_status: 'unsubscribed',
        messageId: 999999, // fresh inbound id: correlation falls back to the phone
        to: '+33612345678',
        ts_event: 1_700_000,
      }),
    });
    expect(res.status).toBe(200);

    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.marketingConsent).toEqual(['email']); // sms removed, email kept
    expect(lead?.consentSource).toBe('sms_stop');

    const notes = await t.run((ctx) => ctx.db.query('leadNotes').collect());
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toContain('STOP');
    expect(notes[0].createdBy).toBeUndefined(); // system note, no author

    // A system write is audited like any other, without a user, so afterChange hears of it.
    const audits = await t.run(async (ctx) =>
      (await ctx.db.query('auditLogs').collect()).filter(
        (a) => (a.metadata as { source?: string } | undefined)?.source === 'sms_stop',
      ),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ entityType: 'lead', entityId: leadId, action: 'update' });
    expect(audits[0]!.userId).toBeUndefined();
    expect(audits[0]!.metadata).toEqual({
      source: 'sms_stop',
      changes: { marketingConsent: { old: ['email', 'sms'], new: ['email'] } },
    });
    // The timeline signs the entry with the system writer, never with an empty actor.
    const timeline = await asIdentity(t, emp.identity).query(
      api.features.timeline.queries.listLeadTimeline,
      { leadId, kinds: ['audit'], paginationOpts: { numItems: 20, cursor: null } },
    );
    const signed = timeline.page.flatMap((e) => (e.kind === 'audit' ? [e.userName] : []));
    expect(signed).toContain('Réponse STOP par SMS');
    expect(signed).toContain('Lien de préférences');
    expect(signed).not.toContain(null);
  });

  test('a STOP reported as a plain reply, and the registration names, revoke the consent too', async () => {
    for (const body of [
      { msg_status: 'replied', reply: ' Stop 36173' },
      { msg_status: 'unsubscribe' },
      { msg_status: 'blacklisted' },
    ]) {
      const { t, emp } = await setup();
      const { leadId } = await seedSmsSend(t, emp);
      const res = await t.fetch('/webhooks/messaging/brevo/sms', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify({ ...body, messageId: 42, to: '+33612345678', ts_event: 1_700_000 }),
      });
      expect(res.status).toBe(200);
      const lead = await t.run((ctx) => ctx.db.get(leadId));
      expect(lead?.marketingConsent).toEqual(['email']);
    }
  });

  test('a STOP without a known message id lands on the latest send to that number', async () => {
    const { t, emp } = await setup();
    await seedSmsSend(t, emp);
    const { leadId } = await seedSmsSend(t, emp);
    await t.fetch('/webhooks/messaging/brevo/sms', {
      method: 'POST',
      headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
      body: JSON.stringify({
        msg_status: 'unsubscribed',
        messageId: 77,
        to: '+33612345678',
        ts_event: 1_700_000,
      }),
    });
    // The second campaign reaches both leads: three sends to the number, the last one takes the STOP.
    const sends = await t.run((ctx) => ctx.db.query('campaignSends').collect());
    expect(sends.map((s) => s.unsubscribedAt)).toEqual([undefined, undefined, 1_700_000_000]);
    expect((await t.run((ctx) => ctx.db.get(leadId)))?.marketingConsent).toEqual(['email']);
  });

  test('a reply that is not a STOP stays a reply', async () => {
    const { t, emp } = await setup();
    const { leadId } = await seedSmsSend(t, emp);
    await t.fetch('/webhooks/messaging/brevo/sms', {
      method: 'POST',
      headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
      body: JSON.stringify({
        msg_status: 'replied',
        reply: 'Merci, je stoppe demain',
        messageId: 43,
        to: '+33612345678',
        ts_event: 1_700_000,
      }),
    });
    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.marketingConsent).toEqual(['email', 'sms']);
    const events = await t.run((ctx) => ctx.db.query('campaignEvents').collect());
    expect(events.map((e) => e.type)).toEqual(['sms_reply']);
  });

  test('a tracked-link click that changes the lead is audited, a click that changes nothing is not', async () => {
    const { t, emp } = await setup();
    const { leadId } = await seedSmsSend(t, emp);
    const token = await t.run(async (ctx) => {
      const send = (await ctx.db.query('campaignSends').collect())[0]!;
      await ctx.db.patch(send.campaignId, {
        trackedLinks: [
          {
            key: 'flag',
            label: 'Intéressé',
            target: { kind: 'standard', field: 'comment' },
            value: 'intéressé',
          },
        ],
      });
      await ctx.db.insert('campaignLinkTokens', {
        token: 'tok-1',
        campaignId: send.campaignId,
        sendId: send._id,
        leadId,
        linkKey: 'flag',
      });
      return 'tok-1';
    });
    const click = () =>
      t.mutation(internal.features.campaigns.internal.handleTrackedLinkClick, { token });
    await click();
    await click();
    const audits = await t.run(async (ctx) =>
      (await ctx.db.query('auditLogs').collect()).filter(
        (a) => (a.metadata as { source?: string } | undefined)?.source === 'tracked_link',
      ),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.metadata).toMatchObject({
      source: 'tracked_link',
      changes: { comment: { new: 'intéressé' } },
    });
    expect((await t.run((ctx) => ctx.db.get(leadId)))?.comment).toBe('intéressé');
  });

  test('a replayed STOP is idempotent: consent and note are not duplicated', async () => {
    const { t, emp } = await setup();
    const { leadId } = await seedSmsSend(t, emp);

    const stop = () =>
      t.fetch('/webhooks/messaging/brevo/sms', {
        method: 'POST',
        headers: { 'x-webhook-secret': WEBHOOK_TOKEN },
        body: JSON.stringify({
          msg_status: 'unsubscribed',
          to: '33612345678',
          ts_event: 1_800_000,
        }),
      });
    await stop();
    await stop();

    const lead = await t.run((ctx) => ctx.db.get(leadId));
    expect(lead?.marketingConsent).toEqual(['email']);
    expect(await t.run((ctx) => ctx.db.query('leadNotes').collect())).toHaveLength(1);
    const stops = await t.run(async (ctx) =>
      (await ctx.db.query('auditLogs').collect()).filter(
        (a) => (a.metadata as { source?: string } | undefined)?.source === 'sms_stop',
      ),
    );
    expect(stops).toHaveLength(1);
    // The replay (same eventAt) was deduplicated in the event log too.
    const events = await t.run((ctx) => ctx.db.query('campaignEvents').collect());
    expect(events.filter((e) => e.type === 'unsubscribed')).toHaveLength(1);
  });
});
