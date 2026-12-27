import { beforeEach, describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import {
  asIdentity,
  clearPresumedConsent,
  createTestConvex,
  pinClock,
  runAll,
  seedLead,
  seedBrevo,
  seedConfig,
  seedEmployee,
  setConsentChannels,
} from './helpers';

const NOW = Date.UTC(2026, 11, 26, 9, 0, 0);
const fn = internal.features.campaigns.internal;

/** Never asked and unsubscribed are two things: the first has no consent, the second also said no. */
describe('opting out without having consented', () => {
  beforeEach(() => {
    pinClock(NOW);
    process.env.BREVO_API_KEY = 'test-brevo-key';
    process.env.BETTER_AUTH_SECRET = 'test-auth-secret';
  });

  async function setup() {
    const t = createTestConvex();
    const emp = await seedEmployee(t, { email: 'agent@example.com', role: 'admin' });
    await seedBrevo(t);
    const as = asIdentity(t, emp.identity);
    const lead = (firstName: string) =>
      as.mutation(api.features.leads.mutations.createLead, {
        firstName,
        lastName: 'Durand',
        email: `${firstName}@example.com`,
        phone: '+33612345678',
      });
    const [asked, refused] = [await lead('jamais'), await lead('non')];
    await clearPresumedConsent(t, asked);
    await clearPresumedConsent(t, refused);
    const get = async (id: Id<'leads'>) => (await t.run((ctx) => ctx.db.get(id)))!;
    const send = (channel: 'email' | 'sms', patch: { unsubscribedAt?: number } = {}) =>
      t.run(async (ctx) => {
        const campaignId = await ctx.db.insert('campaigns', {
          name: 'Ancienne',
          channel,
          status: 'sent',
          totalCount: 1,
          sentCount: 1,
          failedCount: 0,
          updatedAt: NOW,
          createdBy: emp.userId,
        });
        const sendId = await ctx.db.insert('campaignSends', {
          campaignId,
          leadId: refused,
          params: {},
          status: 'sent',
          providerMessageId: `m-${channel}`,
          smsRecipient: channel === 'sms' ? '33612345678' : undefined,
          ...patch,
        });
        return { campaignId, sendId };
      });
    const campaign = async (messageType: 'marketing' | 'transactional') => {
      const campaignId = await as.mutation(api.features.campaigns.mutations.createCampaign, {
        name: 'Relance',
        channel: 'email',
        filter: {},
        subject: 'Bonjour',
        htmlBody: '<p>Bonjour</p>',
        messageType,
      });
      await t.mutation(fn.prepareCampaignBatch, { campaignId, filter: {} });
      return await t.run(async (ctx) =>
        (await ctx.db.query('campaignSends').collect())
          .filter((s) => s.campaignId === campaignId)
          .map((s) => s.leadId),
      );
    };
    return { t, as, lead, asked, refused, get, send, campaign };
  }

  test('a Brevo unsubscribe is kept once, with its proof, and no marketing goes to them again', async () => {
    const w = await setup();
    await w.send('email');
    const event = {
      channel: 'email' as const,
      messageId: 'm-email',
      type: 'unsubscribed' as const,
      eventAt: NOW,
    };
    await w.t.mutation(fn.recordProviderEvents, { events: [event] });
    await w.t.mutation(fn.recordProviderEvents, { events: [{ ...event, eventAt: NOW + 1 }] });

    expect(await w.get(w.refused)).toMatchObject({ marketingConsent: [], optedOut: ['email'] });
    expect((await w.get(w.asked)).optedOut).toBeUndefined();
    const proof = await w.t.run((ctx) => ctx.db.query('consentEvents').collect());
    expect(proof).toHaveLength(1);
    expect(proof[0]).toMatchObject({ channel: 'email', to: 'out', source: 'email_unsubscribe' });

    // The filter is empty: the campaign itself leaves them out.
    await setConsentChannels(w.t, w.asked, ['email']);
    expect(await w.campaign('marketing')).toEqual([w.asked]);
    expect(await w.campaign('transactional')).toEqual([w.asked, w.refused]);
  });

  test('a STOP and « tout désinscrire » count as well; a consent given later takes the refusal back', async () => {
    const w = await setup();
    await w.send('sms');
    await w.t.mutation(fn.recordProviderEvents, {
      events: [{ channel: 'sms', recipient: '+33612345678', type: 'unsubscribed', eventAt: NOW }],
    });
    expect((await w.get(w.refused)).optedOut).toEqual(['sms']);

    const { consentToken } = await w.get(w.asked);
    await w.t.fetch(`/consent/${consentToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unsubscribeAll: true }),
    });
    expect((await w.get(w.asked)).optedOut).toContain('email');

    await setConsentChannels(w.t, w.asked, ['email']);
    expect((await w.get(w.asked)).optedOut).not.toContain('email');
    await setConsentChannels(w.t, w.asked, []);
    expect((await w.get(w.asked)).optedOut).toContain('email');
  });

  test('a resend leaves out who unsubscribed since', async () => {
    const w = await setup();
    const { campaignId, sendId } = await w.send('email');
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.refused, { optedOut: ['email'] });
      await ctx.db.patch(campaignId, { status: 'preparing' });
    });
    await w.t.mutation(fn.resendCampaignBatch, { campaignId });
    expect(await w.t.run((ctx) => ctx.db.get(sendId))).toMatchObject({ status: 'cancelled' });
  });

  test('a merge keeps the refusal', async () => {
    const w = await setup();
    await w.t.run((ctx) => ctx.db.patch(w.refused, { optedOut: ['email'] }));
    await w.as.mutation(api.features.duplicates.mutations.mergeLeads, {
      survivorId: w.asked,
      absorbedId: w.refused,
      fields: {},
    });
    expect((await w.get(w.asked)).optedOut).toEqual(['email']);
  });

  test('a merge keeps an opt-out without an event over the consent the other record was presumed to give', async () => {
    const w = await setup();
    await w.t.run((ctx) => ctx.db.patch(w.refused, { optedOut: ['email'] }));
    const survivorId = await w.lead('neuf');
    await w.as.mutation(api.features.duplicates.mutations.mergeLeads, {
      survivorId,
      absorbedId: w.refused,
      fields: {},
    });
    expect(await w.get(survivorId)).toMatchObject({
      marketingConsent: ['sms', 'telephone_canvassing'],
      optedOut: ['email'],
    });
  });

  test('a channel a form never asked about is no refusal when its contact is merged', async () => {
    const w = await setup();
    // From the form, then a choice on the preference centre: e-mail alone, and a later date than the other record's.
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.asked, {
        marketingConsent: ['email'],
        consentSource: 'preference_center',
        consentUpdatedAt: NOW,
      });
      await ctx.db.insert('consentEvents', {
        leadId: w.asked,
        at: NOW - 1,
        channel: 'email',
        from: 'out',
        to: 'in',
        source: 'form',
      });
    });
    const survivorId = await w.lead('neuf');
    await w.as.mutation(api.features.duplicates.mutations.mergeLeads, {
      survivorId,
      absorbedId: w.asked,
      fields: {},
    });
    const merged = await w.get(survivorId);
    expect(merged.marketingConsent).toEqual(['email', 'sms', 'telephone_canvassing']);
    expect(merged.optedOut ?? []).toEqual([]);
  });

  test('the backfill finds past unsubscribes, and leaves alone who consents today', async () => {
    const w = await setup();
    await w.send('email', { unsubscribedAt: NOW - 1 });
    await w.t.mutation(internal.migrations.optOutsFromSends, {});
    expect((await w.get(w.refused)).optedOut).toEqual(['email']);

    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.refused, { optedOut: undefined, marketingConsent: ['email'] });
      for (const channel of ['email', 'sms'] as const) {
        await ctx.db.insert('consentEvents', {
          leadId: w.refused,
          at: NOW,
          channel,
          from: 'in',
          to: 'out',
          source: 'crm',
        });
      }
    });
    await w.t.mutation(internal.migrations.optOutsFromEvents, {});
    await w.t.mutation(internal.migrations.optOutsFromSends, {});
    expect((await w.get(w.refused)).optedOut).toEqual(['sms']);
  });
});

/** A refusal is the person's, not the record's: it outlives the record, and covers every record of the address. */
describe('a refusal follows the address', () => {
  beforeEach(() => {
    pinClock(NOW);
    process.env.BREVO_API_KEY = 'test-brevo-key';
    process.env.BETTER_AUTH_SECRET = 'test-auth-secret';
  });

  async function setup() {
    const t = createTestConvex();
    const emp = await seedEmployee(t, { email: 'agent@example.com', role: 'admin' });
    await seedConfig(t);
    const as = asIdentity(t, emp.identity);
    const create = (firstName: string, address: { email?: string; phone?: string }) =>
      as.mutation(api.features.leads.mutations.createLead, {
        firstName,
        lastName: 'Durand',
        ...address,
      });
    const get = (id: Id<'leads'>) => t.run((ctx) => ctx.db.get(id));
    return { t, as, create, get };
  }
  const ADA = { email: 'ada@example.com', phone: '06 12 34 56 78' };

  test('a contact deleted then created again keeps their refusals, from the trash or after the purge', async () => {
    const { t, as, create, get } = await setup();
    const first = await create('Ada', ADA);
    await setConsentChannels(t, first, ['telephone_canvassing']);
    await as.mutation(api.features.leads.mutations.deleteLead, { leadId: first });

    const second = await create('Ada', { email: ADA.email });
    expect(await get(second)).toMatchObject({
      marketingConsent: ['telephone_canvassing'],
      optedOut: ['email', 'sms'],
    });

    // Purged: no record is left to say it, the hash does, and gives no address back.
    for (const leadId of [first, second]) {
      await t.run((ctx) => ctx.db.patch(leadId, { deletedAt: 1 }));
    }
    await t.mutation(internal.features.retention.internal.runPurge, {});
    await runAll(t, NOW);
    expect(await get(first)).toBeNull();
    const kept = await t.run((ctx) => ctx.db.query('optOutKeys').collect());
    expect(kept).toHaveLength(2);
    for (const row of kept) expect(row.key).toMatch(/^[0-9a-f]{64}$/);

    expect((await get(await create('Ada', { email: ADA.email })))?.optedOut).toEqual([
      'email',
      'sms',
    ]);
    // On the number alone, only what a number carries: it may be a relative's too.
    const byPhone = await get(await create('Bob', { phone: '+33612345678' }));
    expect(byPhone).toMatchObject({
      marketingConsent: ['email', 'telephone_canvassing'],
      optedOut: ['sms'],
    });
    expect(
      (await get(await create('Eve', { email: 'eve@example.com' })))?.optedOut,
    ).toBeUndefined();
  });

  test('an erased contact leaves their refusal by hash only', async () => {
    const { t, as, create, get } = await setup();
    const leadId = await create('Ada', ADA);
    await setConsentChannels(t, leadId, []);
    await as.mutation(api.features.rgpd.mutations.eraseContact, { leadId, confirm: true });
    await runAll(t, NOW);
    expect(await get(leadId)).toBeNull();
    expect((await get(await create('Ada', ADA)))?.marketingConsent).toEqual([]);
  });

  test('a STOP or an unsubscribe of a message without a send counts for each record of the address, deleted ones included', async () => {
    const { t, as, create, get } = await setup();
    const live = await create('Ada', ADA);
    const twin = await create('Ada bis', ADA);
    const gone = await create('Ada ter', ADA);
    const other = await create('Bob', { email: 'bob@example.com', phone: '0698765432' });
    await as.mutation(api.features.leads.mutations.deleteLead, { leadId: gone });

    await t.mutation(fn.recordProviderEvents, {
      events: [
        {
          channel: 'sms',
          messageId: 'workflow-sms',
          recipient: '33612345678',
          type: 'unsubscribed',
          eventAt: NOW,
        },
        {
          channel: 'email',
          messageId: 'workflow-email',
          recipient: 'Ada@Example.com',
          type: 'spam',
          eventAt: NOW,
        },
      ],
    });
    for (const id of [live, twin, gone]) {
      const lead = await get(id);
      expect(lead?.marketingConsent).toEqual(['telephone_canvassing']);
      expect([...(lead?.optedOut ?? [])].sort()).toEqual(['email', 'sms']);
    }
    expect((await get(other))?.optedOut).toBeUndefined();
    // Created again on that number, no employee may text them from their page either.
    const again = await create('Ada', { phone: ADA.phone });
    expect(await as.query(api.features.messaging.queries.isSmsStopped, { leadId: again })).toBe(
      true,
    );
  });

  test('the preference centre leaves several channels at once, the rest as it stands, and a refused channel beats a type left on', async () => {
    const { t, as, create, get } = await setup();
    await as.mutation(api.features.subscriptions.mutations.ensureDefaults, {});
    const [type] = await as.query(api.features.subscriptions.queries.listSubscriptionTypes, {});
    const leadId = await create('Ada', ADA);
    const token = (await get(leadId))?.consentToken;
    const post = (body: unknown) =>
      t.fetch(`/consent/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const res = await post({
      channels: { email: false, sms: false, postal: 'non', fax: false },
      types: { [type._id]: true },
    });
    expect(res.status).toBe(200);
    expect(await get(leadId)).toMatchObject({
      marketingConsent: ['telephone_canvassing'],
      optedOut: ['email', 'sms'],
      consentSource: 'preference_center',
    });
    await post({ channels: { sms: true } });
    expect(await get(leadId)).toMatchObject({
      marketingConsent: ['telephone_canvassing', 'sms'],
      optedOut: ['email'],
    });
  });

  test('an employee records several refusals at once, one never asked about included', async () => {
    const { as, create, get } = await setup();
    const leadId = await create('Ada', ADA);
    await as.mutation(api.features.consent.mutations.updateLeadConsent, {
      leadId,
      channels: [
        { channel: 'sms', status: 'out' },
        { channel: 'postal', status: 'out' },
      ],
      types: [],
    });
    expect(await get(leadId)).toMatchObject({
      marketingConsent: ['email', 'telephone_canvassing'],
      optedOut: ['sms', 'postal'],
    });
  });

  test('the backfill reads a refusal that only the contact shows, and invents none', async () => {
    const { t, get } = await setup();
    const seeded = (patch: Parameters<typeof seedLead>[1]) => seedLead(t, patch);
    const stop = await seeded({ marketingConsent: ['email'], consentSource: 'sms_stop' });
    const page = await seeded({ marketingConsent: ['postal'], consentSource: 'public_link' });
    const form = await seeded({ marketingConsent: ['email'], consentSource: 'form' });
    const never = await seeded({ marketingConsent: [] });
    await t.mutation(internal.migrations.optOutsFromLeads, {});
    expect((await get(stop))?.optedOut).toEqual(['sms']);
    expect((await get(page))?.optedOut).toEqual(['email', 'sms', 'telephone_canvassing']);
    expect((await get(form))?.optedOut).toBeUndefined();
    expect((await get(never))?.optedOut).toBeUndefined();
  });
});
