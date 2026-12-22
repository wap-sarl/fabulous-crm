import { v } from 'convex/values';
import { employeeQuery, settingsQuery } from '../../_lib/auth';
import { refusal } from '../../_lib/refusal';
import { smsStopped } from '../../lib/consent/smsStop';
import { loadAppConfig } from '../../lib/config/load';
import { messagingWebhookUrl, pickProvider, usableProviders } from '../../lib/messaging/providers';
import { pluginMessaging } from '../../lib/plugins/registry';

const channelProviders = v.object({
  // The one a send goes through when nobody chose.
  default: v.union(v.string(), v.null()),
  options: v.array(v.object({ key: v.string(), label: v.string(), templates: v.boolean() })),
});

/** The providers that can send now, by channel: open to every employee, so nothing secret. */
export const providers = employeeQuery({
  args: {},
  returns: v.object({ email: channelProviders, sms: channelProviders }),
  handler: async (ctx) => {
    const cfg = await loadAppConfig(ctx);
    const of = (channel: 'email' | 'sms') => ({
      default: pickProvider(cfg, channel)?.key ?? null,
      options: usableProviders(cfg, channel),
    });
    return { email: of('email'), sms: of('sms') };
  },
});

/** Whether a STOP keeps this contact from any SMS; false for one the caller cannot see. */
export const isSmsStopped = employeeQuery({
  args: { leadId: v.id('leads') },
  returns: v.boolean(),
  handler: async (ctx, { leadId }) => {
    const lead = await ctx.db.get(leadId);
    return lead !== null && (await smsStopped(ctx, lead));
  },
});

/** A messaging plugin's settings page: what it asks for, whether it is connected, the values that are no secret. */
export const connection = settingsQuery({
  args: { plugin: v.string() },
  returns: v.object({
    label: v.string(),
    fields: v.array(
      v.object({
        key: v.string(),
        label: v.string(),
        secret: v.boolean(),
        optional: v.boolean(),
        placeholder: v.optional(v.string()),
        maxLength: v.optional(v.number()),
        value: v.string(),
      }),
    ),
    webhookUrl: v.string(),
    connected: v.union(
      v.object({ connectedAt: v.number(), connectedBy: v.union(v.string(), v.null()) }),
      v.null(),
    ),
  }),
  handler: async (ctx, { plugin }) => {
    const provider = pluginMessaging(plugin);
    if (!provider) throw refusal('plugin_unknown', { reason: plugin });
    const stored = (await loadAppConfig(ctx))?.messaging?.[plugin];
    const by = stored?.connectedBy ? await ctx.db.get(stored.connectedBy) : null;
    return {
      label: provider.label,
      fields: provider.fields.map((field) => ({
        ...field,
        optional: field.optional ?? false,
        value: field.secret ? '' : (stored?.credentials[field.key] ?? ''),
      })),
      webhookUrl: messagingWebhookUrl(plugin),
      connected: stored
        ? {
            connectedAt: stored.connectedAt,
            connectedBy: by ? `${by.firstName} ${by.lastName}`.trim() : null,
          }
        : null,
    };
  },
});
