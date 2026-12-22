import { v } from 'convex/values';
import { internalMutation, internalQuery } from '../../_generated/server';
import { messagingConnectionValidator } from '../../_lib/validators/messaging';
import { logAudit } from '../../lib/audit/log';
import { loadAppConfig } from '../../lib/config/load';
import { loadInstalledPlugins } from '../../lib/plugins/installed';

/** Whether a messaging plugin is installed, and its connection if it has one (ciphertext). */
export const pluginState = internalQuery({
  args: { plugin: v.string() },
  returns: v.object({
    installed: v.boolean(),
    connection: v.union(messagingConnectionValidator, v.null()),
  }),
  handler: async (ctx, { plugin }) => ({
    installed: (await loadInstalledPlugins(ctx)).some((key) => key === plugin),
    connection: (await loadAppConfig(ctx))?.messaging?.[plugin] ?? null,
  }),
});

/** Keeps a connection (secrets already ciphertext) or, with none, forgets it; audited under the plugin. */
export const setConnection = internalMutation({
  args: {
    plugin: v.string(),
    userId: v.optional(v.id('users')),
    connection: v.union(
      v.object({ credentials: v.record(v.string(), v.string()), webhookToken: v.string() }),
      v.null(),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { plugin, userId, connection }) => {
    const cfg = await loadAppConfig(ctx);
    if (!cfg) throw new Error('Config not initialized');
    const now = Date.now();
    const { [plugin]: previous, ...messaging } = cfg.messaging ?? {};
    if (!connection && !previous) return null;
    if (connection) messaging[plugin] = { ...connection, connectedAt: now, connectedBy: userId };
    await ctx.db.patch(cfg._id, { messaging, updatedAt: now, updatedBy: userId });
    await logAudit({
      ctx,
      userId,
      entityType: 'plugin',
      entityId: plugin,
      action: 'update',
      metadata: { messaging: connection ? 'connected' : 'disconnected' },
    });
    return null;
  },
});
