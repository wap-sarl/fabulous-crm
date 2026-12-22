'use node';

import { v } from 'convex/values';
import { internal } from '../../_generated/api';
import type { Id } from '../../_generated/dataModel';
import { employeeAction } from '../../_lib/auth';
import { refusal } from '../../_lib/refusal';
import { campaignChannelValidator } from '../../_lib/validators/crm';
import { authComponent } from '../../auth';
import { textToHtml, wrapEmailHtml } from '../../lib/email/render';
import {
  requireProvider,
  resolveEmailProvider,
  resolveSmsProvider,
} from '../../lib/messaging/providers';
import type { SendResult } from '../../lib/messaging/types';
import { isEmailWhitelisted, isPhoneWhitelisted } from '../../lib/shared/devWhitelist';
import { withStopLine } from '../../lib/sms/stop';
import { sendEmail } from '../email/send';

/** « E-mail » and « SMS » on a contact's page: one message written by an employee, sent at once and kept as a done activity. A missing marketing consent is the page's warning, a STOP is refused here. */
export const sendToContact = employeeAction({
  args: {
    leadId: v.id('leads'),
    channel: campaignChannelValidator,
    provider: v.optional(v.string()),
    // For an e-mail only.
    subject: v.optional(v.string()),
    body: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const authUser = await authComponent.safeGetAuthUser(ctx);
    if (!authUser) throw new Error('Unauthorized: employees only');
    const cfg = await ctx.runQuery(internal.features.config.internal.getConfig);
    const provider = requireProvider(cfg, args.channel, args.provider).key;
    const message: {
      userId: Id<'users'>;
      to: string;
      subject: string;
      body: string;
    } = await ctx.runMutation(internal.features.messaging.internal.prepareContactMessage, {
      authId: authUser._id,
      leadId: args.leadId,
      channel: args.channel,
      subject: args.subject,
      body: args.body,
    });

    let result: SendResult;
    if (args.channel === 'email') {
      // A development deployment writes only to the whitelisted addresses.
      if (!isEmailWhitelisted(message.to, process.env.DEV_WHITELIST_EMAILS)) {
        throw refusal('email_not_whitelisted');
      }
      const resolved = (await resolveEmailProvider(cfg, provider))!;
      result = await sendEmail(resolved, {
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: wrapEmailHtml(textToHtml(message.body)),
      });
    } else {
      if (!isPhoneWhitelisted(`+${message.to}`, process.env.DEV_WHITELIST_PHONES)) {
        throw refusal('phone_not_whitelisted');
      }
      const resolved = (await resolveSmsProvider(cfg, provider))!;
      result = await resolved.sms.send(resolved.connection, {
        recipient: message.to,
        content: withStopLine(message.body),
        type: 'marketing',
      });
    }
    if (!result.ok) {
      throw refusal('message_refused', {
        message: `Le fournisseur a refusé le message : ${result.error ?? result.status}`,
      });
    }
    await ctx.runMutation(internal.features.messaging.internal.recordContactMessage, {
      userId: message.userId,
      leadId: args.leadId,
      channel: args.channel,
      subject: message.subject,
      body: message.body,
    });
    return null;
  },
});
