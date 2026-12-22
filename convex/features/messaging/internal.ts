import { v } from 'convex/values';
import { internalMutation, internalQuery } from '../../_generated/server';
import { refusal } from '../../_lib/refusal';
import { campaignChannelValidator } from '../../_lib/validators/crm';
import { messagingConnectionValidator } from '../../_lib/validators/messaging';
import { createActivityRecord } from '../../lib/activities/records';
import { logAudit } from '../../lib/audit/log';
import { loadAppConfig } from '../../lib/config/load';
import { smsStopped } from '../../lib/consent/smsStop';
import { requireSendAllowed } from '../../lib/extensions/gates';
import { loadInstalledPlugins } from '../../lib/plugins/installed';
import { employeeOf } from '../../lib/roles/employee';
import { loadVisibility, scopedReader } from '../../lib/roles/visibility';
import { isNotDeleted } from '../../lib/shared/db';
import { smsRecipientOf } from '../../lib/sms/recipient';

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

/** Longest message by channel: a SMS of ten parts, an e-mail that stays far from the size of a document. */
const MAX_BODY = { sms: 1500, email: 50_000 };
const MAX_SUBJECT = 250;

/** Everything that can refuse a message to one contact, before anything leaves: the caller's visibility, the text, the address, a STOP, the allowance. */
export const prepareContactMessage = internalMutation({
  args: {
    authId: v.string(),
    leadId: v.id('leads'),
    channel: campaignChannelValidator,
    subject: v.optional(v.string()),
    body: v.string(),
  },
  returns: v.object({
    userId: v.id('users'),
    to: v.string(),
    subject: v.string(),
    body: v.string(),
  }),
  handler: async (ctx, args) => {
    const user = await employeeOf(ctx, args.authId);
    const lead = await scopedReader(ctx, await loadVisibility(ctx, user)).get(args.leadId);
    if (!lead || !isNotDeleted(lead)) throw refusal('lead_not_found');

    const body = args.body.trim();
    const subject = args.subject?.trim() ?? '';
    const isSms = args.channel === 'sms';
    if (!body || (!isSms && !subject)) throw refusal('message_empty');
    if (body.length > MAX_BODY[args.channel] || subject.length > MAX_SUBJECT) {
      throw refusal('message_too_long');
    }
    const to = isSms ? smsRecipientOf(lead.phone) : lead.email?.trim();
    if (!to) throw refusal(isSms ? 'lead_phone_invalid' : 'lead_email_missing');
    if (isSms && (await smsStopped(ctx, lead))) throw refusal('sms_stopped');

    await requireSendAllowed(ctx, { source: 'contact', channel: args.channel, count: 1 });
    return { userId: user._id, to, subject, body };
  },
});

/** The message that left, on the contact's page: a done activity of its author. */
export const recordContactMessage = internalMutation({
  args: {
    userId: v.id('users'),
    leadId: v.id('leads'),
    channel: campaignChannelValidator,
    subject: v.string(),
    body: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await createActivityRecord(
      ctx,
      {
        type: args.channel,
        title: args.channel === 'sms' ? 'SMS envoyé' : args.subject,
        description: args.body,
        status: 'done',
        ownerId: args.userId,
        leadId: args.leadId,
      },
      { changedBy: args.userId },
    );
    return null;
  },
});
