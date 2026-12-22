'use node';

import { v } from 'convex/values';
import { internalAction } from '../../_generated/server';
import { internal } from '../../_generated/api';
import { isEmailWhitelisted, isPhoneWhitelisted } from '../../lib/shared/devWhitelist';
import {
  providerMessageId,
  requireProvider,
  resolveEmailProvider,
  resolveSmsProvider,
} from '../../lib/messaging/providers';
import type { SendResult } from '../../lib/messaging/types';
import { renderPlaceholders, wrapEmailHtml } from '../../lib/email/render';
import { smsRecipientOf } from '../../lib/sms/recipient';
import { withStopLine } from '../../lib/sms/stop';
import { createEmailDispatcher } from '../email/send';
import { variantContent } from '../../lib/campaigns/variants';
import type { CampaignSendStatus } from '../../schema';
import { refusalText } from '../../_lib/refusal';
import { scheduledWorkAllowed } from '../../lib/extensions/gates';
import { SCHEDULED_WORK_RETRY_MS } from '../../lib/extensions/types';

const BATCH_DELAY_MS = 1000;

/** Sends one batch of a campaign's pending sends, then reschedules itself until none is left. */
export const sendCampaignBatch = internalAction({
  args: { campaignId: v.id('campaigns') },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Every call of the chain goes through scheduleCampaignDrain, so the campaign knows its next call and the hourly restart can tell a broken chain from a sleeping one.
    const again = (at: number) =>
      ctx.runMutation(internal.features.campaigns.internal.scheduleCampaignDrain, {
        campaignId: args.campaignId,
        at,
      });
    // Deferred (e.g. a suspended deployment): the pending sends wait untouched for the next attempt.
    if (!(await scheduledWorkAllowed(ctx, 'campaign_drain'))) {
      await again(Date.now() + SCHEDULED_WORK_RETRY_MS);
      return null;
    }
    const cfg = await ctx.runQuery(internal.features.config.internal.getConfig);

    const batch = await ctx.runQuery(internal.features.campaigns.internal.getPendingSends, {
      campaignId: args.campaignId,
    });

    // Nothing due yet: the drain sleeps until the next send's time.
    if (batch && batch.sends.length === 0 && batch.nextAt !== undefined) {
      await again(batch.nextAt);
      return null;
    }
    if (!batch || batch.sends.length === 0) {
      await ctx.runMutation(internal.features.campaigns.internal.markCampaignComplete, {
        campaignId: args.campaignId,
      });
      return null;
    }
    // The holdout is due and the test undecided: decided first, the batch is read again with the winner.
    if (batch.winnerPending) {
      await ctx.runMutation(internal.features.campaigns.internal.decideAbWinner, {
        campaignId: args.campaignId,
      });
      await again(Date.now());
      return null;
    }

    const isSms = batch.channel === 'sms';

    // The campaign's own provider, or the default of its channel for one older than the choice.
    const sms = isSms ? await resolveSmsProvider(cfg, batch.provider) : null;
    const email = isSms ? null : await resolveEmailProvider(cfg, batch.provider);
    const provider = sms ?? email;
    if (!provider) {
      console.error(`Campaign ${args.campaignId}: its provider cannot send`);
      let error = '';
      try {
        requireProvider(cfg, isSms ? 'sms' : 'email', batch.provider);
      } catch (e) {
        error = refusalText(e, '');
      }
      // Every pending send is failed, not left in `pending`: the failure shows, and can be retried once the provider is back; the campaign completes with the last batch.
      await ctx.runMutation(internal.features.campaigns.internal.failPendingSends, {
        campaignId: args.campaignId,
        error,
      });
      return null;
    }

    const results: {
      sendId: (typeof batch.sends)[number]['sendId'];
      status: CampaignSendStatus;
      providerMessageId?: string;
      error?: string;
    }[] = [];

    const outcome = (result: SendResult) => ({
      status: result.ok ? ('sent' as const) : ('failed' as const),
      providerMessageId: result.messageId && providerMessageId(provider.key, result.messageId),
      error: result.ok ? undefined : result.error,
    });

    // Pooled, and only for custom-HTML email campaigns: the SMS and provider-template paths do not use it.
    const dispatcher = email && batch.htmlBody ? createEmailDispatcher(email) : null;

    try {
      for (const send of batch.sends) {
        if (sms) {
          if (!send.phone) {
            results.push({ sendId: send.sendId, status: 'skipped_no_phone' });
            continue;
          }

          const recipient = smsRecipientOf(send.phone);
          if (!recipient) {
            results.push({
              sendId: send.sendId,
              status: 'failed',
              error: `Numéro de téléphone invalide : ${send.phone}`,
            });
            continue;
          }

          // In dev, only whitelisted numbers are actually contacted.
          if (!isPhoneWhitelisted(send.phone, process.env.DEV_WHITELIST_PHONES)) {
            results.push({
              sendId: send.sendId,
              status: 'sent',
              providerMessageId: 'dev_whitelist_skip',
            });
            continue;
          }

          const content = withStopLine(renderPlaceholders(batch.smsBody ?? '', send.params, false));
          const result = await sms.sms.send(sms.connection, {
            recipient,
            content,
            type: batch.messageType ?? 'marketing',
          });
          results.push({ sendId: send.sendId, ...outcome(result) });
          continue;
        }

        if (!send.email) {
          results.push({ sendId: send.sendId, status: 'skipped_no_email' });
          continue;
        }

        // In dev, only whitelisted addresses are actually contacted.
        if (!isEmailWhitelisted(send.email, process.env.DEV_WHITELIST_EMAILS)) {
          results.push({
            sendId: send.sendId,
            status: 'sent',
            providerMessageId: 'dev_whitelist_skip',
          });
          continue;
        }

        // A custom (WYSIWYG) email goes through the dispatcher; without an HTML body, the template path below applies.
        if (batch.htmlBody) {
          // The variant the send tests, or the winner for the holdout.
          const content = variantContent(batch, send.variant ?? batch.abTest?.winner);
          const subject = renderPlaceholders(content.subject ?? '', send.params, false);
          const htmlContent = wrapEmailHtml(
            renderPlaceholders(content.htmlBody ?? batch.htmlBody, send.params),
          );
          const result = await dispatcher!.send({
            to: [{ email: send.email }],
            subject,
            htmlContent,
          });
          results.push({ sendId: send.sendId, ...outcome(result) });
          continue;
        }

        const templates = email && 'email' in email ? email.email.templates : undefined;
        if (!email || !('email' in email) || !templates || batch.providerTemplateId === undefined) {
          results.push({
            sendId: send.sendId,
            status: 'failed',
            error: 'La campagne n’a ni contenu ni modèle que son fournisseur puisse envoyer.',
          });
          continue;
        }
        const result = await templates.send(email.connection, {
          to: [{ email: send.email }],
          sender: email.sender,
          templateId: batch.providerTemplateId,
          params: send.params,
        });
        results.push({ sendId: send.sendId, ...outcome(result) });
      }
    } catch (err) {
      // A fatal error mid-drain would leave the campaign in `sending` forever: what was sent is recorded, the rest is failed so it can be retried.
      console.error('Campaign send batch crashed:', err);
      if (results.length > 0) {
        await ctx.runMutation(internal.features.campaigns.internal.recordSendResults, {
          campaignId: args.campaignId,
          results,
        });
      }
      await ctx.runMutation(internal.features.campaigns.internal.failPendingSends, {
        campaignId: args.campaignId,
        error: "Erreur lors de l'envoi — réessayez.",
      });
      return null;
    } finally {
      dispatcher?.close();
    }

    await ctx.runMutation(internal.features.campaigns.internal.recordSendResults, {
      campaignId: args.campaignId,
      results,
    });

    // The next batch; markCampaignComplete fires when drained.
    await again(Date.now() + BATCH_DELAY_MS);
    return null;
  },
});
