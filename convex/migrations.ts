import { Migrations } from '@convex-dev/migrations';
import { components, internal } from './_generated/api';
import type { DataModel } from './_generated/dataModel';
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
import { leadListMemberCounts } from './lib/leadLists/members';
import { leadsByLifecycleTrigger, leadsByOwnerTrigger } from './lib/leads/aggregates';
import { startStatsCount } from './lib/campaigns/stats';
import { recordedLogoImage } from './lib/config/logoImage';
import { pluginsWithData } from './lib/plugins/installed';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './lib/security/crypto';

// Online migrations (@convex-dev/migrations): `bunx convex run migrations:run '{"fn":"migrations:<name>"}'`.
export const migrations = new Migrations<DataModel>(components.migrations);
export const run = migrations.runner();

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
  if (!config.email) return { auth, ...connectors };
  const email = { ...config.email };
  for (const field of ['brevoApiKey', 'brevoWebhookSecret', 'smtpPass'] as const) {
    const value = config.email[field];
    if (value !== undefined) email[field] = await rewrite(value);
  }
  return { auth, email, ...connectors };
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
