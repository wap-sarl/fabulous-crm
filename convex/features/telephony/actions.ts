import { v } from 'convex/values';
import { internal } from '../../_generated/api';
import type { Id } from '../../_generated/dataModel';
import { employeeAction } from '../../_lib/auth';
import { refusal } from '../../_lib/refusal';
import { authComponent } from '../../auth';
import { pluginTelephony } from '../../lib/plugins/registry';
import { decryptSecret, encryptSecret } from '../../lib/security/crypto';
import { isPhoneWhitelisted } from '../../lib/shared/devWhitelist';

async function authIdOf(ctx: Parameters<typeof authComponent.safeGetAuthUser>[0]) {
  const authUser = await authComponent.safeGetAuthUser(ctx);
  if (!authUser) throw new Error('Unauthorized: employees only');
  return authUser._id;
}

async function decryptAll(stored: Record<string, string>): Promise<Record<string, string>> {
  const entries = await Promise.all(
    Object.entries(stored).map(async ([key, value]) => [key, await decryptSecret(value)] as const),
  );
  return Object.fromEntries(entries);
}

/** The telephony plugin of that key, installed: what its settings page connects. */
function providerOf(plugin: string) {
  const provider = pluginTelephony(plugin);
  if (!provider) throw refusal('plugin_unknown', { reason: plugin });
  return provider;
}

/** « Connecter »: the provider checks the credentials by registering the webhook of finished calls; both are kept as ciphertext. For the settings right. */
export const connect = employeeAction({
  args: { plugin: v.string(), credentials: v.record(v.string(), v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId: Id<'users'> = await ctx.runQuery(
      internal.features.telephony.internal.settingsUserOf,
      {
        authId: await authIdOf(ctx),
      },
    );
    const provider = providerOf(args.plugin);
    const state = await ctx.runQuery(internal.features.telephony.internal.pluginState, {
      plugin: args.plugin,
    });
    if (!state.installed) throw refusal('plugin_not_installed', { plugin: args.plugin });
    const credentials: Record<string, string> = {};
    for (const { key, label } of provider.credentials) {
      const value = args.credentials[key]?.trim();
      if (!value)
        throw refusal('telephony_credential_missing', {
          reason: key,
          message: `${label} manquant.`,
        });
      credentials[key] = value;
    }
    const siteUrl = process.env.CONVEX_SITE_URL;
    if (!siteUrl) throw new Error('Configuration manquante : CONVEX_SITE_URL');
    const webhook = await provider.connect(
      credentials,
      `${siteUrl}/webhooks/telephony/${args.plugin}`,
    );
    await ctx.runMutation(internal.features.telephony.internal.saveConnection, {
      plugin: args.plugin,
      userId,
      credentials: Object.fromEntries(
        await Promise.all(
          Object.entries(credentials).map(
            async ([k, val]) => [k, await encryptSecret(val)] as const,
          ),
        ),
      ),
      webhookToken: await encryptSecret(webhook.webhookToken),
      webhookId: webhook.webhookId,
    });
    return null;
  },
});

/** « Déconnecter »: the webhook is removed at the provider when it can be, the connection forgotten in any case. */
export const disconnect = employeeAction({
  args: { plugin: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId: Id<'users'> = await ctx.runQuery(
      internal.features.telephony.internal.settingsUserOf,
      {
        authId: await authIdOf(ctx),
      },
    );
    const provider = providerOf(args.plugin);
    const { settings } = await ctx.runQuery(internal.features.telephony.internal.pluginState, {
      plugin: args.plugin,
    });
    if (!settings) return null;
    try {
      await provider.disconnect(await decryptAll(settings.credentials), settings.webhookId);
    } catch (e) {
      // A provider that cannot be reached keeps its webhook; the CRM no longer accepts its calls.
      console.error('[telephony] webhook not removed', args.plugin, e);
    }
    await ctx.runMutation(internal.features.telephony.internal.clearConnection, {
      plugin: args.plugin,
      userId,
    });
    return null;
  },
});

/** « Appeler »: the lead's number in the caller's app at the provider, where they start the call; the call comes back as an activity through the webhook. */
export const dial = employeeAction({
  args: { leadId: v.id('leads') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target: {
      plugin: string;
      credentials: Record<string, string>;
      userId: Id<'users'>;
      email: string;
      to: string;
    } = await ctx.runQuery(internal.features.telephony.internal.dialTarget, {
      authId: await authIdOf(ctx),
      leadId: args.leadId,
    });
    // A development deployment rings only the whitelisted numbers, as it texts only them.
    if (!isPhoneWhitelisted(target.to, process.env.DEV_WHITELIST_PHONES)) {
      throw refusal('phone_not_whitelisted', { reason: 'telephony_dial' });
    }
    await ctx.runMutation(internal.features.telephony.internal.rememberDial, {
      userId: target.userId,
      phone: target.to,
      leadId: args.leadId,
    });
    await providerOf(target.plugin).dial(await decryptAll(target.credentials), {
      email: target.email,
      to: target.to,
    });
    return null;
  },
});
