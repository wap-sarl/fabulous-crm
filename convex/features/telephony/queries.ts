import { v } from 'convex/values';
import { employeeQuery, settingsQuery } from '../../_lib/auth';
import { refusal } from '../../_lib/refusal';
import { loadAppConfig } from '../../lib/config/load';
import { pluginTelephony } from '../../lib/plugins/registry';
import { activeTelephony } from './internal';

/** Whether « Appeler » is shown, and through what: an installed and connected telephony plugin. */
export const dialer = employeeQuery({
  args: {},
  returns: v.union(v.object({ label: v.string() }), v.null()),
  handler: async (ctx) => {
    const active = await activeTelephony(ctx);
    return active ? { label: active.provider.label } : null;
  },
});

/** A telephony plugin's settings page: what it asks for, whether it is connected, never a credential. */
export const connection = settingsQuery({
  args: { plugin: v.string() },
  returns: v.object({
    label: v.string(),
    credentials: v.array(
      v.object({ key: v.string(), label: v.string(), placeholder: v.optional(v.string()) }),
    ),
    webhookUrl: v.string(),
    connected: v.union(
      v.object({ connectedAt: v.number(), connectedBy: v.union(v.string(), v.null()) }),
      v.null(),
    ),
  }),
  handler: async (ctx, { plugin }) => {
    const provider = pluginTelephony(plugin);
    if (!provider) throw refusal('plugin_unknown', { reason: plugin });
    const settings = (await loadAppConfig(ctx))?.telephony?.[plugin];
    const by = settings?.connectedBy ? await ctx.db.get(settings.connectedBy) : null;
    return {
      label: provider.label,
      credentials: provider.credentials.map((c) => ({ ...c })),
      webhookUrl: `${process.env.CONVEX_SITE_URL ?? ''}/webhooks/telephony/${plugin}`,
      connected: settings
        ? {
            connectedAt: settings.connectedAt,
            connectedBy: by ? `${by.firstName} ${by.lastName}`.trim() : null,
          }
        : null,
    };
  },
});
