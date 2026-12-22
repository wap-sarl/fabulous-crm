import { v } from 'convex/values';
import type { Id } from '../../_generated/dataModel';
import { internalMutation, internalQuery, type QueryCtx } from '../../_generated/server';
import { refusal } from '../../_lib/refusal';
import { callEventValidator, telephonySettingsValidator } from '../../_lib/validators/telephony';
import { createActivityRecord } from '../../lib/activities/records';
import { logAudit } from '../../lib/audit/log';
import { loadAppConfig } from '../../lib/config/load';
import { phoneKey } from '../../lib/duplicates/detection';
import { loadInstalledPlugins } from '../../lib/plugins/installed';
import { pluginTelephony } from '../../lib/plugins/registry';
import { loadVisibility, scopedReader } from '../../lib/roles/visibility';
import { isNotDeleted } from '../../lib/shared/db';
import { callActivity } from '../../lib/telephony/calls';

async function employeeOf(ctx: QueryCtx, authId: string) {
  const user = await ctx.db
    .query('users')
    .withIndex('by_authId', (q) => q.eq('authId', authId))
    .first();
  if (user?.type !== 'employee' || user.deletedAt !== undefined) {
    throw new Error('Unauthorized: employees only');
  }
  return user;
}

/** The telephony plugin « Appeler » goes through: the first of the catalogue that is installed and connected, or null. */
export async function activeTelephony(ctx: Pick<QueryCtx, 'db'>) {
  const cfg = await loadAppConfig(ctx);
  for (const plugin of await loadInstalledPlugins(ctx)) {
    const provider = pluginTelephony(plugin);
    const settings = cfg?.telephony?.[plugin];
    if (provider && settings) return { plugin, provider, settings };
  }
  return null;
}

/** For the connection actions, which have no db: the caller holds the settings right. */
export const settingsUserOf = internalQuery({
  args: { authId: v.string() },
  returns: v.id('users'),
  handler: async (ctx, { authId }) => {
    const user = await employeeOf(ctx, authId);
    if (!(await loadVisibility(ctx, user)).access.settings) {
      throw new Error('Unauthorized: settings access');
    }
    return user._id;
  },
});

/** Whether a telephony plugin is installed, and its connection if it has one. */
export const pluginState = internalQuery({
  args: { plugin: v.string() },
  returns: v.object({
    installed: v.boolean(),
    settings: v.union(telephonySettingsValidator, v.null()),
  }),
  handler: async (ctx, { plugin }) => {
    const installed = (await loadInstalledPlugins(ctx)).some((key) => key === plugin);
    const settings = (await loadAppConfig(ctx))?.telephony?.[plugin] ?? null;
    return { installed, settings };
  },
});

/** Who dials whom: the caller's email (their login at the provider) and the lead's number in E.164, read under the caller's visibility, with the plugin to go through. */
export const dialTarget = internalQuery({
  args: { authId: v.string(), leadId: v.id('leads') },
  returns: v.object({
    plugin: v.string(),
    credentials: v.record(v.string(), v.string()),
    userId: v.id('users'),
    email: v.string(),
    to: v.string(),
  }),
  handler: async (ctx, args) => {
    const user = await employeeOf(ctx, args.authId);
    const active = await activeTelephony(ctx);
    if (!active) throw refusal('telephony_not_connected');
    const db = scopedReader(ctx, await loadVisibility(ctx, user));
    const lead = await db.get(args.leadId);
    if (!lead || !isNotDeleted(lead)) throw refusal('lead_not_found');
    const to = phoneKey(lead.phone);
    if (!to?.startsWith('+')) {
      throw refusal('lead_phone_invalid', { message: 'Ce contact n’a pas de numéro appelable.' });
    }
    return {
      plugin: active.plugin,
      credentials: active.settings.credentials,
      userId: user._id,
      email: user.email,
      to,
    };
  },
});

/** Remembers which lead the user rang at that number, for the call the webhook brings back. One row per user and number. */
export const rememberDial = internalMutation({
  args: { userId: v.id('users'), phone: v.string(), leadId: v.id('leads') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const dialedAt = Date.now();
    const known = await ctx.db
      .query('telephonyDials')
      .withIndex('by_user_phone', (q) => q.eq('userId', args.userId).eq('phone', args.phone))
      .first();
    if (known) await ctx.db.patch(known._id, { leadId: args.leadId, dialedAt });
    else await ctx.db.insert('telephonyDials', { ...args, dialedAt });
    return null;
  },
});

/** Keeps a connection (already ciphertext), audited under the plugin. */
export const saveConnection = internalMutation({
  args: {
    plugin: v.string(),
    userId: v.id('users'),
    credentials: v.record(v.string(), v.string()),
    webhookToken: v.string(),
    webhookId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { plugin, userId, ...connection }) => {
    const cfg = await loadAppConfig(ctx);
    if (!cfg) throw new Error('Config not initialized');
    const now = Date.now();
    const telephony = {
      ...cfg.telephony,
      [plugin]: { ...connection, connectedAt: now, connectedBy: userId },
    };
    await ctx.db.patch(cfg._id, { telephony, updatedAt: now, updatedBy: userId });
    await logAudit({
      ctx,
      userId,
      entityType: 'plugin',
      entityId: plugin,
      action: 'update',
      metadata: { telephony: 'connected' },
    });
    return null;
  },
});

export const clearConnection = internalMutation({
  args: { plugin: v.string(), userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { plugin, userId }) => {
    const cfg = await loadAppConfig(ctx);
    if (!cfg?.telephony?.[plugin]) return null;
    const { [plugin]: _gone, ...telephony } = cfg.telephony;
    await ctx.db.patch(cfg._id, { telephony, updatedAt: Date.now(), updatedBy: userId });
    await logAudit({
      ctx,
      userId,
      entityType: 'plugin',
      entityId: plugin,
      action: 'update',
      metadata: { telephony: 'disconnected' },
    });
    return null;
  },
});

/** A finished call: a done `call` activity on the lead whose number it is, owned by the CRM user of the same email. Nothing when no lead has that number, or when the call is already recorded (providers retry). */
export const recordCall = internalMutation({
  args: { plugin: v.string(), call: callEventValidator },
  returns: v.union(v.id('activities'), v.null()),
  handler: async (ctx, { plugin, call }) => {
    const provider = pluginTelephony(plugin);
    if (!provider) return null;
    const telephonyCallId = `${plugin}:${call.id}`;
    const recorded = await ctx.db
      .query('activities')
      .withIndex('by_telephonyCallId', (q) => q.eq('telephonyCallId', telephonyCallId))
      .first();
    if (recorded) return null;

    const phone = phoneKey(call.remoteNumber);
    if (!phone) return null;
    const email = call.userEmail?.trim().toLowerCase();
    const owner = email
      ? await ctx.db
          .query('users')
          .withIndex('by_email_type', (q) =>
            q.eq('email', email).eq('type', 'employee').eq('deletedAt', undefined),
          )
          .first()
      : null;

    // An outgoing call goes on the lead its caller rang through « Appeler » at that number: several contacts can share it.
    const dial =
      owner && call.direction === 'outbound'
        ? await ctx.db
            .query('telephonyDials')
            .withIndex('by_user_phone', (q) => q.eq('userId', owner._id).eq('phone', phone))
            .first()
        : null;
    const dialed = dial ? await ctx.db.get(dial.leadId) : null;
    // ponytail: otherwise the first live lead of that number; an incoming call to a shared number goes to one of them.
    const lead =
      dialed && isNotDeleted(dialed)
        ? dialed
        : (
            await ctx.db
              .query('leads')
              .withIndex('by_dedupe_phone', (q) => q.eq('dedupe.phone', phone))
              .take(20)
          ).find(isNotDeleted);
    if (!lead) return null;

    // A trashed company would refuse the activity: the call goes on the lead alone.
    const company = lead.companyId ? await ctx.db.get(lead.companyId) : null;
    const companyId: Id<'companies'> | undefined =
      company && isNotDeleted(company) ? company._id : undefined;

    return await createActivityRecord(
      ctx,
      {
        type: 'call',
        ...callActivity(call, provider.label),
        status: 'done',
        ownerId: owner?._id,
        leadId: lead._id,
        companyId,
        telephonyCallId,
      },
      {},
    );
  },
});
