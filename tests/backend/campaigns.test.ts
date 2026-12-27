import { describe, expect, test } from 'bun:test';
import type { FunctionArgs } from 'convex/server';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import {
  asIdentity,
  createTestConvex,
  matchingLeads,
  seedEmployee,
  seedLead,
  setConsentChannels,
  type SeededEmployee,
  type T,
  seedBrevo,
} from './helpers';

async function setup(): Promise<{ t: T; emp: SeededEmployee }> {
  const t = createTestConvex();
  await seedBrevo(t);
  const emp = await seedEmployee(t, { email: 'agent@example.com' });
  return { t, emp };
}

type CampaignFilter = FunctionArgs<
  typeof internal.features.campaigns.internal.prepareCampaignBatch
>['filter'];

async function prepareCampaign(t: T, campaignId: Id<'campaigns'>, filter: CampaignFilter = {}) {
  let cursor: string | undefined;
  for (;;) {
    const res = await t.mutation(internal.features.campaigns.internal.prepareCampaignBatch, {
      campaignId,
      filter,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if (res.isDone) return;
    cursor = res.continueCursor ?? undefined;
  }
}

/** The consent gate: the rule the composer seeds for a marketing send is the one the server resolves recipients with. */
const emailConsentFilter = {
  advancedFilter: {
    combinator: 'and' as const,
    groups: [
      {
        combinator: 'and' as const,
        rules: [
          {
            field: { kind: 'standard' as const, field: 'marketingConsent' as const },
            operator: 'contains' as const,
            value: ['email'],
          },
        ],
      },
    ],
  },
};

describe('recipient resolution by consent (matchingLeadsPage)', () => {
  test('the marketing consent rule excludes non-consenting leads', async () => {
    const { t, emp } = await setup();
    const as = asIdentity(t, emp.identity);
    const consenting = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Oui',
      lastName: 'Consent',
      email: 'oui@example.com',
    });
    const notConsenting = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Non',
      lastName: 'Consent',
      email: 'non@example.com',
    });
    await setConsentChannels(t, consenting, ['email']);
    await setConsentChannels(t, notConsenting, []);

    const result = await matchingLeads(as, emailConsentFilter);
    expect(result.leadIds).toContain(consenting);
    expect(result.leadIds).not.toContain(notConsenting);

    // Transactional sends use no consent rule: both leads match.
    const unfiltered = await matchingLeads(as, {});
    expect(unfiltered.leadIds).toContain(consenting);
    expect(unfiltered.leadIds).toContain(notConsenting);
  });
});

describe('a marketing campaign without a subscription requires the consent of its channel', () => {
  const rule = (
    field: 'email' | 'phone' | 'firstName' | 'marketingConsent',
    operator: 'isNotEmpty' | 'contains',
    value?: string | string[],
  ) => ({ field: { kind: 'standard' as const, field }, operator, value });

  /** (address and consent) or (« Prénom contient Julie »): what the builder makes of a second group. */
  const orFilter = (channel: 'email' | 'sms'): CampaignFilter => ({
    advancedFilter: {
      combinator: 'or',
      groups: [
        {
          combinator: 'and',
          rules: [
            rule(channel === 'sms' ? 'phone' : 'email', 'isNotEmpty'),
            rule('marketingConsent', 'contains', [channel]),
          ],
        },
        { combinator: 'and', rules: [rule('firstName', 'contains', 'Julie')] },
      ],
    },
  });

  /** One contact per standing towards the two channels, all reachable on both. */
  async function seedContacts(t: T) {
    const phone = '+33612345678';
    return {
      email: await seedLead(t, { firstName: 'Julie', phone, marketingConsent: ['email'] }),
      sms: await seedLead(t, { firstName: 'Julie', phone, marketingConsent: ['sms'] }),
      none: await seedLead(t, { firstName: 'Julie', phone, marketingConsent: [] }),
    };
  }

  /** The recipients the preview counts and those the preparation writes. */
  async function resolve(
    t: T,
    emp: SeededEmployee,
    channel: 'email' | 'sms',
    messageType: 'marketing' | 'transactional' | undefined,
    filter: CampaignFilter,
  ) {
    const as = asIdentity(t, emp.identity);
    const previewed = await matchingLeads(as, {
      ...filter,
      consentChannel: messageType === 'transactional' ? undefined : channel,
    });
    const campaignId = await as.mutation(api.features.campaigns.mutations.createCampaign, {
      name: 'Relance',
      channel,
      messageType,
      filter,
      ...(channel === 'sms'
        ? { smsBody: 'Bonjour' }
        : { subject: 'Bonjour', htmlBody: '<p>Contenu</p>' }),
    });
    await prepareCampaign(t, campaignId, filter);
    const sends = await t.run((ctx) => ctx.db.query('campaignSends').collect());
    return { previewed: previewed.leadIds.sort(), sent: sends.map((s) => s.leadId).sort() };
  }

  for (const channel of ['email', 'sms'] as const) {
    test(`${channel}: an « ou » around the consent rule, or no rule at all, reaches only who consented`, async () => {
      for (const filter of [orFilter(channel), {}]) {
        const { t, emp } = await setup();
        const contacts = await seedContacts(t);
        const { previewed, sent } = await resolve(t, emp, channel, 'marketing', filter);
        expect(sent).toEqual([contacts[channel]]);
        expect(previewed).toEqual(sent);
      }
    });

    test(`${channel}: a transactional campaign asks for no consent`, async () => {
      const { t, emp } = await setup();
      const contacts = await seedContacts(t);
      const { previewed, sent } = await resolve(
        t,
        emp,
        channel,
        'transactional',
        orFilter(channel),
      );
      expect(sent).toEqual(Object.values(contacts).sort());
      expect(previewed).toEqual(sent);
    });
  }

  test('a campaign that names no type is a marketing one, a legacy row without type or channel too', async () => {
    const { t, emp } = await setup();
    const contacts = await seedContacts(t);
    const { sent } = await resolve(t, emp, 'email', undefined, {});
    expect(sent).toEqual([contacts.email]);

    const legacy = await t.run((ctx) =>
      ctx.db.insert('campaigns', {
        name: 'Ancienne',
        status: 'preparing',
        totalCount: 0,
        sentCount: 0,
        failedCount: 0,
        updatedAt: Date.now(),
      }),
    );
    await prepareCampaign(t, legacy);
    const sends = await t.run((ctx) =>
      ctx.db
        .query('campaignSends')
        .withIndex('by_campaign', (q) => q.eq('campaignId', legacy))
        .collect(),
    );
    expect(sends.map((s) => s.leadId)).toEqual([contacts.email]);
  });
});

describe('createCampaign', () => {
  async function createLeads(t: T, emp: SeededEmployee): Promise<Id<'leads'>[]> {
    const as = asIdentity(t, emp.identity);
    const withEmail = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Avec',
      lastName: 'Email',
      email: 'avec@example.com',
    });
    const withoutEmail = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Sans',
      lastName: 'Email',
      email: '',
    });
    return [withEmail, withoutEmail];
  }

  test('prepares one send per recipient, skipping recipients without an email', async () => {
    const { t, emp } = await setup();
    const [withEmail, withoutEmail] = await createLeads(t, emp);
    const campaignId = await asIdentity(t, emp.identity).mutation(
      api.features.campaigns.mutations.createCampaign,
      {
        name: 'Newsletter test',
        channel: 'email',
        messageType: 'transactional',
        filter: {},
        subject: 'Bonjour',
        htmlBody: '<p>Contenu</p>',
      },
    );

    // Creation only stages the campaign; recipients arrive via the prep chain.
    let campaign = await t.run((ctx) => ctx.db.get(campaignId));
    expect(campaign?.status).toBe('preparing');
    expect(campaign?.totalCount).toBe(0);
    expect(await t.run((ctx) => ctx.db.query('campaignSends').collect())).toHaveLength(0);

    await prepareCampaign(t, campaignId);

    campaign = await t.run((ctx) => ctx.db.get(campaignId));
    expect(campaign?.totalCount).toBe(2);
    expect(campaign?.failedCount).toBe(1); // the no-email skip
    expect(campaign?.status).toBe('sending');

    const sends = await t.run((ctx) => ctx.db.query('campaignSends').collect());
    expect(sends).toHaveLength(2);
    const byLead = new Map(sends.map((s) => [s.leadId, s]));
    expect(byLead.get(withEmail)?.status).toBe('pending');
    expect(byLead.get(withEmail)?.email).toBe('avec@example.com');
    expect(byLead.get(withoutEmail)?.status).toBe('skipped_no_email');
  });

  test('the campaign filter drives recipient resolution server-side', async () => {
    const { t, emp } = await setup();
    const as = asIdentity(t, emp.identity);
    const consenting = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Oui',
      lastName: 'Consent',
      email: 'oui@example.com',
    });
    const notConsenting = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Non',
      lastName: 'Consent',
      email: 'non@example.com',
    });
    await setConsentChannels(t, consenting, ['email']);
    await setConsentChannels(t, notConsenting, []);

    const campaignId = await as.mutation(api.features.campaigns.mutations.createCampaign, {
      name: 'Marketing filtrée',
      channel: 'email',
      filter: emailConsentFilter,
      subject: 'Bonjour',
      htmlBody: '<p>Contenu</p>',
    });
    await prepareCampaign(t, campaignId, emailConsentFilter);

    const sends = await t.run((ctx) => ctx.db.query('campaignSends').collect());
    expect(sends).toHaveLength(1);
    expect(sends[0]?.leadId).toBe(consenting);
    expect(sends.map((s) => s.leadId)).not.toContain(notConsenting);
  });

  test('preparation spans multiple batches beyond the page size', async () => {
    const { t, emp } = await setup();
    // PREP_BATCH is 200 — 205 leads forces at least two pages.
    for (let i = 0; i < 205; i++) {
      await seedLead(t, { email: `bulk-${i}@example.com` });
    }
    const campaignId = await asIdentity(t, emp.identity).mutation(
      api.features.campaigns.mutations.createCampaign,
      {
        name: 'Grosse campagne',
        channel: 'email',
        messageType: 'transactional',
        filter: {},
        subject: 'Bonjour',
        htmlBody: '<p>Contenu</p>',
      },
    );
    await prepareCampaign(t, campaignId);

    const campaign = await t.run((ctx) => ctx.db.get(campaignId));
    expect(campaign?.totalCount).toBe(205);
    expect(campaign?.failedCount).toBe(0);
    expect(campaign?.status).toBe('sending');
    const sends = await t.run((ctx) => ctx.db.query('campaignSends').collect());
    expect(sends).toHaveLength(205);
    expect(sends.every((s) => s.status === 'pending')).toBe(true);
  });

  test('a campaign deleted mid-preparation stops the chain without new sends', async () => {
    const { t, emp } = await setup();
    await seedLead(t, { email: 'a@example.com' });
    const campaignId = await asIdentity(t, emp.identity).mutation(
      api.features.campaigns.mutations.createCampaign,
      {
        name: 'Annulée',
        channel: 'email',
        filter: {},
        subject: 'Bonjour',
        htmlBody: '<p>Contenu</p>',
      },
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(campaignId, { deletedAt: Date.now() });
    });

    const res = await t.mutation(internal.features.campaigns.internal.prepareCampaignBatch, {
      campaignId,
      filter: {},
    });
    expect(res.isDone).toBe(true);
    expect(await t.run((ctx) => ctx.db.query('campaignSends').collect())).toHaveLength(0);
    const campaign = await t.run((ctx) => ctx.db.get(campaignId));
    expect(campaign?.status).toBe('preparing'); // untouched, just abandoned
  });

  test('rejects an empty name and an invalid Brevo template id', async () => {
    const { t, emp } = await setup();
    await createLeads(t, emp);
    const as = asIdentity(t, emp.identity);
    await expect(
      as.mutation(api.features.campaigns.mutations.createCampaign, {
        name: '   ',
        channel: 'email',
        filter: {},
        subject: 'S',
        htmlBody: '<p>x</p>',
      }),
    ).rejects.toThrow('Le nom de la campagne est requis.');
    await expect(
      as.mutation(api.features.campaigns.mutations.createCampaign, {
        name: 'Template',
        channel: 'email',
        filter: {},
        providerTemplateId: '-1',
      }),
    ).rejects.toThrow('ID de modèle Brevo invalide.');
  });

  test('a custom email without a subject is rejected', async () => {
    const { t, emp } = await setup();
    await createLeads(t, emp);
    await expect(
      asIdentity(t, emp.identity).mutation(api.features.campaigns.mutations.createCampaign, {
        name: 'Sans objet',
        channel: 'email',
        filter: {},
        htmlBody: '<p>x</p>',
      }),
    ).rejects.toThrow('L’objet de l’e-mail est requis.');
  });
});
