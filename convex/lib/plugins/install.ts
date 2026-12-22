import { internal } from '../../_generated/api';
import type { Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import { refusal } from '../../_lib/refusal';
import { pluginKeySchema } from '../../_lib/validators/plugins';
import { logAudit } from '../audit/log';
import { loadAppConfig } from '../config/load';
import { resolveInstalledPlugins } from './installed';

/** The one write: a plugin joins or leaves the installed list, audited, the webhooks of a connected messaging plugin following; asking for the state it is in changes nothing. */
export async function setInstalled(
  ctx: MutationCtx,
  userId: Id<'users'> | undefined,
  key: string,
  installed: boolean,
) {
  const parsed = pluginKeySchema.safeParse(key);
  if (!parsed.success) throw refusal('plugin_unknown', { reason: key });
  const cfg = await loadAppConfig(ctx);
  if (!cfg) throw new Error('Config not initialized');
  const current = await resolveInstalledPlugins(ctx, cfg);
  if (current.includes(parsed.data) === installed) return { installed: current };
  const next = installed
    ? [...current, parsed.data]
    : current.filter((plugin) => plugin !== parsed.data);
  await ctx.db.patch(cfg._id, { plugins: next, updatedAt: Date.now(), updatedBy: userId });
  await logAudit({
    ctx,
    userId,
    entityType: 'plugin',
    entityId: parsed.data,
    action: 'update',
    metadata: { installed },
  });
  if (cfg.messaging?.[parsed.data]) {
    await ctx.scheduler.runAfter(0, internal.features.messaging.actions.syncWebhooks, {
      plugin: parsed.data,
    });
  }
  return { installed: next };
}
