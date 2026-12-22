import { v } from 'convex/values';
import { internal } from '../../_generated/api';
import type { Id } from '../../_generated/dataModel';
import { type ActionCtx, internalAction } from '../../_generated/server';
import { employeeAction } from '../../_lib/auth';
import { refusal } from '../../_lib/refusal';
import { authComponent } from '../../auth';
import {
  messagingWebhookUrl,
  openConnection,
  providerMessageId,
  resolveEmailProvider,
} from '../../lib/messaging/providers';
import type { MessagingProvider } from '../../lib/messaging/types';
import { pluginMessaging } from '../../lib/plugins/registry';
import { encryptSecret, randomToken } from '../../lib/security/crypto';

const self = internal.features.messaging.internal;

/** The caller, who holds the settings right. */
async function settingsUser(ctx: ActionCtx): Promise<Id<'users'>> {
  const authUser = await authComponent.safeGetAuthUser(ctx);
  if (!authUser) throw new Error('Unauthorized: employees only');
  return await ctx.runQuery(internal.features.telephony.internal.settingsUserOf, {
    authId: authUser._id,
  });
}

function providerOf(plugin: string): MessagingProvider {
  const provider = pluginMessaging(plugin);
  if (!provider) throw refusal('plugin_unknown', { reason: plugin });
  return provider;
}

/** What the page sent, trimmed and held to what the provider declares; anything else is dropped. */
function checkFields(
  provider: MessagingProvider,
  values: Record<string, string>,
): Record<string, string> {
  const checked: Record<string, string> = {};
  for (const { key, label, optional, maxLength } of provider.fields) {
    const value = values[key]?.trim() ?? '';
    if (!value && !optional) {
      throw refusal('messaging_field_missing', {
        reason: key,
        message: `${label} : à renseigner.`,
      });
    }
    if (maxLength !== undefined && value.length > maxLength) {
      throw refusal('messaging_field_too_long', {
        reason: key,
        message: `${label} : ${maxLength} caractères au plus.`,
      });
    }
    checked[key] = value;
  }
  return checked;
}

async function encryptFields(provider: MessagingProvider, values: Record<string, string>) {
  const stored: Record<string, string> = {};
  for (const { key, secret } of provider.fields) {
    stored[key] = secret ? await encryptSecret(values[key] ?? '') : (values[key] ?? '');
  }
  return stored;
}

async function connectPlugin(
  ctx: ActionCtx,
  args: { plugin: string; credentials: Record<string, string> },
  userId: Id<'users'> | undefined,
): Promise<void> {
  const provider = providerOf(args.plugin);
  const state = await ctx.runQuery(self.pluginState, { plugin: args.plugin });
  if (!state.installed) throw refusal('plugin_not_installed', { plugin: args.plugin });
  // Its webhooks belong to those credentials: they go first, with « Déconnecter ».
  if (state.connection) throw refusal('messaging_already_connected', { plugin: args.plugin });
  if (!process.env.CONVEX_SITE_URL) throw new Error('Configuration manquante : CONVEX_SITE_URL');
  const credentials = checkFields(provider, args.credentials);
  const webhookToken = randomToken();
  await provider.connect({
    credentials,
    webhookUrl: messagingWebhookUrl(args.plugin),
    webhookToken,
  });
  await ctx.runMutation(self.setConnection, {
    plugin: args.plugin,
    userId,
    connection: {
      credentials: await encryptFields(provider, credentials),
      webhookToken: await encryptSecret(webhookToken),
    },
  });
}

const connectArgs = { plugin: v.string(), credentials: v.record(v.string(), v.string()) };

/** « Connecter »: the provider checks the credentials by registering the plugin's webhooks. For the settings right. */
export const connect = employeeAction({
  args: connectArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    await connectPlugin(ctx, args, await settingsUser(ctx));
    return null;
  },
});

/** The same from the command line, installing the plugin first: a deployment nobody can sign in to for want of an e-mail provider gets one. */
export const connectFromCli = internalAction({
  args: connectArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    providerOf(args.plugin);
    await ctx.runMutation(internal.features.plugins.internal.install, { key: args.plugin });
    await connectPlugin(ctx, args, undefined);
    return null;
  },
});

/** « Enregistrer » while connected: what is no secret changes, the credentials and the webhooks stay. */
export const updateFields = employeeAction({
  args: { plugin: v.string(), values: v.record(v.string(), v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await settingsUser(ctx);
    const provider = providerOf(args.plugin);
    const { connection } = await ctx.runQuery(self.pluginState, { plugin: args.plugin });
    if (!connection) throw refusal('messaging_not_connected', { plugin: args.plugin });
    const open = provider.fields.filter((field) => !field.secret);
    const values = checkFields({ ...provider, fields: open }, args.values);
    await ctx.runMutation(self.setConnection, {
      plugin: args.plugin,
      userId,
      connection: {
        credentials: { ...connection.credentials, ...values },
        webhookToken: connection.webhookToken,
      },
    });
    return null;
  },
});

/** « Déconnecter »: the webhooks are removed at the provider when it can be reached, the credentials forgotten in any case. */
export const disconnect = employeeAction({
  args: { plugin: v.string() },
  returns: v.null(),
  handler: async (ctx, { plugin }) => {
    const userId = await settingsUser(ctx);
    const provider = providerOf(plugin);
    const { connection } = await ctx.runQuery(self.pluginState, { plugin });
    if (!connection) return null;
    try {
      await provider.disconnect(await openConnection(plugin, connection));
    } catch (e) {
      // Its calls get a 404 from now on; a next connection finds the webhooks by their address.
      console.error('[messaging] webhooks not removed', plugin, e);
    }
    await ctx.runMutation(self.setConnection, { plugin, userId, connection: null });
    return null;
  },
});

/** The webhooks follow the plugin: removed at the provider once it is uninstalled, registered again once it is back. What to do is read when it runs, so two quick clicks end on the last. */
export const syncWebhooks = internalAction({
  args: { plugin: v.string() },
  returns: v.null(),
  handler: async (ctx, { plugin }) => {
    const { installed, connection } = await ctx.runQuery(self.pluginState, { plugin });
    if (!connection) return null;
    const provider = providerOf(plugin);
    const open = await openConnection(plugin, connection);
    await (installed ? provider.connect(open) : provider.disconnect(open));
    return null;
  },
});

/** Events written per mutation. */
const HISTORY_CHUNK = 100;

/** Replays the e-mail events a provider kept into the campaigns (a replay is dropped by the usual dedup), one page per call and the next page scheduled: for the time a webhook was missing. Run from the command line. */
export const backfillEmailEvents = internalAction({
  args: { plugin: v.string(), days: v.number(), offset: v.optional(v.number()) },
  returns: v.object({ recorded: v.number(), skipped: v.number(), more: v.boolean() }),
  handler: async (ctx, args): Promise<{ recorded: number; skipped: number; more: boolean }> => {
    const cfg = await ctx.runQuery(internal.features.config.internal.getConfig);
    const provider = await resolveEmailProvider(cfg, args.plugin);
    if (!provider || !('email' in provider)) throw refusal('messaging_not_connected');
    const { history, historyDays = 0 } = provider.email;
    if (!history) throw refusal('messaging_no_history');
    if (!Number.isInteger(args.days) || args.days < 1 || args.days > historyDays) {
      throw new Error(`days : un entier de 1 à ${historyDays}`);
    }
    const offset = args.offset ?? 0;
    const page = await history(provider.connection, { days: args.days, offset });
    const events = page.events.map((event) => ({
      ...event,
      messageId: providerMessageId(args.plugin, event.messageId),
    }));
    for (let i = 0; i < events.length; i += HISTORY_CHUNK) {
      await ctx.runMutation(internal.features.campaigns.internal.recordProviderEvents, {
        events: events.slice(i, i + HISTORY_CHUNK),
      });
    }
    const more = page.nextOffset !== null;
    // One line per page: a run through `convex run` only returns its first page's counts.
    console.log(
      `[messaging] backfill ${args.plugin}: offset ${offset}, ${events.length} recorded, ${page.skipped} skipped${more ? ', next page scheduled' : ''}`,
    );
    if (page.nextOffset !== null) {
      await ctx.scheduler.runAfter(0, internal.features.messaging.actions.backfillEmailEvents, {
        ...args,
        offset: page.nextOffset,
      });
    }
    return { recorded: events.length, skipped: page.skipped, more };
  },
});
