import { Migrations } from '@convex-dev/migrations';
import { components, internal } from './_generated/api';
import type { DataModel, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import type { AppConfig } from './_lib/validators/appConfig';
import { activitiesByOwnerTrigger, activitiesByTeamTrigger } from './lib/activities/aggregates';
import {
  companiesByOwnerTrigger,
  companiesTotalTrigger,
  leadsByCompanyTrigger,
} from './lib/companies/aggregates';
import {
  dealsByOwnerStageTrigger,
  dealsByOwnerStatusTrigger,
  dealsByPipelineStatusTrigger,
  dealsByStageTrigger,
} from './lib/deals/aggregates';
import { dedupeKeys, rppsKey } from './lib/duplicates/detection';
import { leadListMemberCounts } from './lib/leadLists/members';
import { leadsByLifecycleTrigger, leadsByOwnerTrigger } from './lib/leads/aggregates';
import { internalMutation } from './_lib/functions';
import type { MarketingConsentChannel } from './_lib/validators/crm';
import { ALL_CHANNELS } from './lib/consent/choice';
import { startStatsCount } from './lib/campaigns/stats';
import { recordedLogoImage } from './lib/config/logoImage';
import { providerMessageId } from './lib/messaging/providers';
import { pluginsWithData } from './lib/plugins/installed';
import { pluginMessaging } from './lib/plugins/registry';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './lib/security/crypto';

// Online migrations (@convex-dev/migrations): `bunx convex run migrations:run '{"fn":"migrations:<name>"}'`.
export const migrations = new Migrations<DataModel>(components.migrations);
export const run = migrations.runner();
// For the ones that change what a contact consents to: through the triggers, so scores and dynamic lists follow.
const consentMigrations = new Migrations<DataModel>(components.migrations, { internalMutation });

/** The one provider there was before the messaging plugins, by its key. */
const LEGACY_PROVIDER = 'brevo';

type Rewrite = (value: string) => Promise<string>;

/** Every stored secret of a config document rewritten through `rewrite`; absent fields stay absent. */
async function rewriteSecrets(config: AppConfig, rewrite: Rewrite): Promise<Partial<AppConfig>> {
  const auth = { ...config.auth };
  if (config.auth.ssoProviders) {
    auth.ssoProviders = await Promise.all(
      config.auth.ssoProviders.map(async (p) => ({
        ...p,
        clientSecret: await rewrite(p.clientSecret),
      })),
    );
  }
  if (config.auth.socialProviders) {
    auth.socialProviders = await Promise.all(
      config.auth.socialProviders.map(async (p) => ({
        ...p,
        clientSecret: await rewrite(p.clientSecret),
      })),
    );
  }
  const connectors = config.connectors
    ? {
        connectors: await Promise.all(
          config.connectors.map(async (c) => ({
            ...c,
            clientSecret: await rewrite(c.clientSecret),
          })),
        ),
      }
    : {};
  // The connections of the plugins: everything a telephony one keeps, what a messaging one keeps as ciphertext (a field that is no secret stays readable).
  const all = async (values: Record<string, string>) =>
    Object.fromEntries(
      await Promise.all(Object.entries(values).map(async ([k, val]) => [k, await rewrite(val)])),
    ) as Record<string, string>;
  const plugins: Partial<AppConfig> = {};
  if (config.telephony) {
    plugins.telephony = {};
    for (const [key, stored] of Object.entries(config.telephony)) {
      plugins.telephony[key] = {
        ...stored,
        credentials: await all(stored.credentials),
        webhookToken: await rewrite(stored.webhookToken),
      };
    }
  }
  if (config.messaging) {
    plugins.messaging = {};
    for (const [key, stored] of Object.entries(config.messaging)) {
      const credentials = { ...stored.credentials };
      for (const field of pluginMessaging(key)?.fields ?? []) {
        const value = credentials[field.key];
        if (field.secret && value) credentials[field.key] = await rewrite(value);
      }
      plugins.messaging[key] = {
        ...stored,
        credentials,
        webhookToken: await rewrite(stored.webhookToken),
      };
    }
  }
  if (!config.email) return { auth, ...connectors, ...plugins };
  const email = { ...config.email };
  if (email.smtpPass !== undefined) email.smtpPass = await rewrite(email.smtpPass);
  return { auth, email, ...connectors, ...plugins };
}

/** Secrets written before SECRETS_KEY existed become ciphertext; already encrypted ones are left alone. */
export const encryptAppConfigSecrets = migrations.define({
  table: 'appConfig',
  migrateOne: async (_ctx, config) =>
    await rewriteSecrets(config, async (value) =>
      value && !isEncryptedSecret(value) ? await encryptSecret(value) : value,
    ),
});

/** Rotation: everything re-encrypted with SECRETS_KEY_NEXT (decrypted with either key first). */
export const rotateAppConfigSecrets = migrations.define({
  table: 'appConfig',
  migrateOne: async (_ctx, config) =>
    await rewriteSecrets(config, async (value) =>
      value ? await encryptSecret(await decryptSecret(value)) : value,
    ),
});

/** Connector tokens follow the same two steps as the config's secrets: encrypt what was written in clear, then rotate. */
export const encryptConnectorTokens = migrations.define({
  table: 'connectorAccounts',
  migrateOne: async (_ctx, account) => ({
    refreshToken: isEncryptedSecret(account.refreshToken)
      ? account.refreshToken
      : await encryptSecret(account.refreshToken),
    ...(account.accessToken && !isEncryptedSecret(account.accessToken)
      ? { accessToken: await encryptSecret(account.accessToken) }
      : {}),
  }),
});

export const rotateConnectorTokens = migrations.define({
  table: 'connectorAccounts',
  migrateOne: async (_ctx, account) => ({
    refreshToken: await encryptSecret(await decryptSecret(account.refreshToken)),
    ...(account.accessToken
      ? { accessToken: await encryptSecret(await decryptSecret(account.accessToken)) }
      : {}),
  }),
});

/** The campaigns older than the counters get theirs: each one not counted yet starts its count, which goes on in scheduled pages (`startStatsCount`). */
export const countCampaignStats = migrations.define({
  table: 'campaigns',
  migrateOne: async (ctx, campaign) => {
    if (campaign.statsCountedThrough === undefined) await startStatsCount(ctx, campaign._id);
  },
});

export const backfillCampaignStats = migrations.runner(internal.migrations.countCampaignStats);

/** A config from before the plugins gets the list it was resolved to (the plugins whose data exists) written down; nothing changes for the person, with or without this run. */
export const addPluginsInUse = migrations.define({
  table: 'appConfig',
  migrateOne: async (ctx, config) =>
    config.plugins === undefined ? { plugins: await pluginsWithData(ctx) } : undefined,
});

export const installPluginsInUse = migrations.runner(internal.migrations.addPluginsInUse);

/** A logo uploaded before its type was recorded keeps its place in the system e-mails: the type is read from the stored file (lib/config/logoImage.ts). */
export const addLogoType = migrations.define({
  table: 'appConfig',
  migrateOne: async (ctx, config) => await recordedLogoImage(ctx, config),
});

export const recordLogoType = migrations.runner(internal.migrations.addLogoType);

// Rows brought in by `convex import` fire no trigger: the counters never saw them. Each migration below adds the rows its counters miss and leaves the others where they are.
export const countLeads = migrations.define({
  table: 'leads',
  migrateOne: async (ctx, lead) => {
    const seen = { id: lead._id, operation: 'insert', oldDoc: null, newDoc: lead } as const;
    await leadsByOwnerTrigger(ctx, seen);
    await leadsByLifecycleTrigger(ctx, seen);
    await leadsByCompanyTrigger(ctx, seen);
  },
});

export const countCompanies = migrations.define({
  table: 'companies',
  migrateOne: async (ctx, company) => {
    const seen = { id: company._id, operation: 'insert', oldDoc: null, newDoc: company } as const;
    await companiesTotalTrigger(ctx, seen);
    await companiesByOwnerTrigger(ctx, seen);
  },
});

export const countDeals = migrations.define({
  table: 'deals',
  migrateOne: async (ctx, deal) => {
    const seen = { id: deal._id, operation: 'insert', oldDoc: null, newDoc: deal } as const;
    await dealsByStageTrigger(ctx, seen);
    await dealsByPipelineStatusTrigger(ctx, seen);
    await dealsByOwnerStageTrigger(ctx, seen);
    await dealsByOwnerStatusTrigger(ctx, seen);
  },
});

export const countActivities = migrations.define({
  table: 'activities',
  migrateOne: async (ctx, activity) => {
    const seen = { id: activity._id, operation: 'insert', oldDoc: null, newDoc: activity } as const;
    await activitiesByOwnerTrigger(ctx, seen);
    await activitiesByTeamTrigger(ctx, seen);
  },
});

export const countListMembers = migrations.define({
  table: 'leadListMembers',
  migrateOne: async (ctx, member) => {
    await leadListMemberCounts.insertIfDoesNotExist(ctx, member);
  },
});

export const recount = migrations.runner([
  internal.migrations.countLeads,
  internal.migrations.countCompanies,
  internal.migrations.countDeals,
  internal.migrations.countActivities,
  internal.migrations.countListMembers,
]);

// Brevo was part of the core before it was a plugin. These three empty what it left there; its account is connected again from the plugin's page.

/** The old Brevo credentials are forgotten: nothing reads them any more. */
export const dropLegacySendingConfig = migrations.define({
  table: 'appConfig',
  migrateOne: async (_ctx, { email }) =>
    email && {
      email: {
        ...email,
        brevoApiKey: undefined,
        brevoWebhookSecret: undefined,
        brevoSmsSender: undefined,
      },
    },
});

/** A campaign's provider and template under their new names; an e-mail campaign that named no provider went through Brevo, and so did every SMS. */
export const moveCampaignProviders = migrations.define({
  table: 'campaigns',
  migrateOne: async (_ctx, campaign) => {
    if (campaign.provider !== undefined) return undefined;
    return {
      provider: campaign.emailProvider ?? LEGACY_PROVIDER,
      providerTemplateId: campaign.brevoTemplateId?.toString(),
      emailProvider: undefined,
      brevoTemplateId: undefined,
    };
  },
});

/** A send's id under its new name, with its provider, so that the events still to come find it. */
export const moveSendMessageIds = migrations.define({
  table: 'campaignSends',
  migrateOne: async (_ctx, { brevoMessageId }) =>
    brevoMessageId === undefined
      ? undefined
      : {
          providerMessageId: providerMessageId(LEGACY_PROVIDER, brevoMessageId),
          brevoMessageId: undefined,
        },
});

export const moveToMessagingPlugins = migrations.runner([
  internal.migrations.dropLegacySendingConfig,
  internal.migrations.moveCampaignProviders,
  internal.migrations.moveSendMessageIds,
]);

/** A past refusal written on the contact, unless they consent to the channel today. */
async function recordPastOptOut(
  ctx: Pick<MutationCtx, 'db'>,
  leadId: Id<'leads'>,
  channel: MarketingConsentChannel,
): Promise<void> {
  const lead = await ctx.db.get(leadId);
  if (!lead || lead.marketingConsent.includes(channel) || lead.optedOut?.includes(channel)) return;
  await ctx.db.patch(leadId, { optedOut: [...(lead.optedOut ?? []), channel] });
}

/** Opt-outs from before `leads.optedOut`: the withdrawals kept as events, then the unsubscribes only the send remembers. */
export const optOutsFromEvents = consentMigrations.define({
  table: 'consentEvents',
  migrateOne: async (ctx, event) => {
    if (event.channel && event.to === 'out') {
      await recordPastOptOut(ctx, event.leadId, event.channel);
    }
  },
});

export const optOutsFromSends = consentMigrations.define({
  table: 'campaignSends',
  migrateOne: async (ctx, send) => {
    if (send.unsubscribedAt === undefined) return;
    const campaign = await ctx.db.get(send.campaignId);
    await recordPastOptOut(ctx, send.leadId, campaign?.channel ?? 'email');
  },
});

/** The refusals only the contact shows, from before the events or brought in by an import: a STOP, an unsubscribe, or the channels left off by someone who chose on the public page. */
export const optOutsFromLeads = consentMigrations.define({
  table: 'leads',
  migrateOne: async (ctx, lead) => {
    const refused: MarketingConsentChannel[] =
      lead.consentSource === 'sms_stop'
        ? ['sms']
        : lead.consentSource === 'email_unsubscribe'
          ? ['email']
          : lead.consentSource === 'public_link'
            ? ALL_CHANNELS
            : [];
    for (const channel of refused) await recordPastOptOut(ctx, lead._id, channel);
  },
});

export const backfillOptOuts = migrations.runner([
  internal.migrations.optOutsFromEvents,
  internal.migrations.optOutsFromSends,
  internal.migrations.optOutsFromLeads,
]);

/** The contacts from before the RPPS was a duplicate key get it, so an import finds them by it. */
export const addRppsKeys = migrations.define({
  table: 'leads',
  migrateOne: async (ctx, lead) => {
    const rpps = await rppsKey(ctx, lead.customProperties);
    return rpps === lead.dedupe?.rpps ? undefined : { dedupe: dedupeKeys(lead, rpps) };
  },
});

export const stampRppsKeys = migrations.runner(internal.migrations.addRppsKeys);
