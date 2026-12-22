import type { MutationCtx } from '../../_generated/server';
import type { CampaignEvent, CampaignEventType } from '../../_lib/validators/crm';
import type { EmailEvent, SmsEvent } from '../../_lib/validators/messaging';
import type { WorkflowEmailEvent, WorkflowSmsEvent } from '../../_lib/validators/workflows';
import { applyConsentChoice } from '../consent/choice';
import { insertSystemNote } from '../leads/notes';
import { BEHAVIOURAL_CAMPAIGN_EVENTS, profilingExcluded, stampLeadSignal } from '../leads/signals';
import { dispatchWorkflowTrigger } from '../workflows/dispatch';

/** Campaign event → workflow trigger event, per channel. Unmapped types don't trigger. */
const EMAIL_TRIGGER_EVENT: Partial<Record<CampaignEventType, WorkflowEmailEvent>> = {
  delivered: 'delivered',
  opened: 'opened',
  clicked: 'clicked',
  hard_bounce: 'hard_bounce',
  soft_bounce: 'soft_bounce',
  unsubscribed: 'unsubscribed',
};
const SMS_TRIGGER_EVENT: Partial<Record<CampaignEventType, WorkflowSmsEvent>> = {
  delivered: 'delivered',
  sms_reply: 'sms_reply',
  unsubscribed: 'stop',
};

/** A provider retries a webhook with the same event timestamp, so an identical `(type, eventAt)` is a replay and is dropped; workflow triggers fire from here only, and inherit that dedup. */
async function insertCampaignEventIfNew(
  ctx: MutationCtx,
  event: CampaignEvent,
): Promise<'recorded' | 'duplicate' | 'excluded'> {
  // The single gate for behavioural events: a contact who objected to profiling gets no row, no signal, no trigger.
  if (
    BEHAVIOURAL_CAMPAIGN_EVENTS.has(event.type) &&
    profilingExcluded(await ctx.db.get(event.leadId))
  ) {
    return 'excluded';
  }
  // A send has tens of events at most.
  const existing = await ctx.db
    .query('campaignEvents')
    .withIndex('by_send', (q) => q.eq('sendId', event.sendId))
    .collect();
  if (existing.some((e) => e.type === event.type && e.eventAt === event.eventAt)) {
    return 'duplicate';
  }
  await ctx.db.insert('campaignEvents', event);

  if (event.type === 'opened') {
    await stampLeadSignal(ctx, event.leadId, 'email_open', event.eventAt);
  } else if (event.type === 'clicked' || event.type === 'link_click') {
    await stampLeadSignal(ctx, event.leadId, 'email_click', event.eventAt);
  } else if (event.type === 'sms_reply') {
    await stampLeadSignal(ctx, event.leadId, 'activity', event.eventAt);
  }

  const campaign = await ctx.db.get(event.campaignId);
  const channel = campaign?.channel ?? 'email';
  if (channel === 'sms') {
    const smsEvent = SMS_TRIGGER_EVENT[event.type];
    if (smsEvent) {
      await dispatchWorkflowTrigger(ctx, event.leadId, {
        type: 'campaign_sms_event',
        event: smsEvent,
        campaignId: event.campaignId,
      });
    }
  } else {
    const emailEvent = EMAIL_TRIGGER_EVENT[event.type];
    if (emailEvent) {
      await dispatchWorkflowTrigger(ctx, event.leadId, {
        type: 'campaign_email_event',
        event: emailEvent,
        campaignId: event.campaignId,
      });
    }
  }
  return 'recorded';
}

/** An e-mail event is tied to its send by the id the provider gave; the send's `openedAt` and `clickedAt` are first-only. */
export async function recordEmailEvent(
  ctx: MutationCtx,
  args: Omit<EmailEvent, 'channel'>,
): Promise<void> {
  const send = await ctx.db
    .query('campaignSends')
    .withIndex('by_providerMessageId', (q) => q.eq('providerMessageId', args.messageId))
    .first();
  if (!send) {
    // Dev-whitelist skips and non-campaign transactional mail land here.
    console.warn('E-mail event: no campaignSend for messageId', args.messageId);
    return;
  }

  const type = args.type;
  const outcome = await insertCampaignEventIfNew(ctx, {
    campaignId: send.campaignId,
    sendId: send._id,
    leadId: send.leadId,
    type,
    eventAt: args.eventAt,
    url: args.url,
    reason: args.reason,
  });
  // An objection leaves the send unstamped too: nothing says the person opened or clicked.
  if (outcome === 'excluded') return;

  if (type === 'opened' && send.openedAt === undefined) {
    await ctx.db.patch(send._id, { openedAt: args.eventAt });
  }
  if (type === 'clicked' && send.clickedAt === undefined) {
    await ctx.db.patch(send._id, { clickedAt: args.eventAt });
  }
  // A click on the consent link stays a click, the preference centre says what the person decided.
  if (type !== 'unsubscribed') return;
  if (send.unsubscribedAt === undefined) {
    await ctx.db.patch(send._id, { unsubscribedAt: args.eventAt });
  }

  // The provider's own unsubscribe (its link, or the mailbox's List-Unsubscribe button) is an email opt-out that names no type: the channel goes, and each email type with it, as a STOP does for SMS.
  const lead = await ctx.db.get(send.leadId);
  if (!lead || lead.deletedAt !== undefined) return;
  if (!lead.marketingConsent.includes('email')) return;
  await applyConsentChoice(
    ctx,
    lead,
    { channels: lead.marketingConsent.filter((channel) => channel !== 'email') },
    { source: 'email_unsubscribe' },
  );
  await insertSystemNote(
    ctx,
    lead._id,
    'Désinscription email : le contact s’est désabonné depuis un e-mail (lien du fournisseur ou de sa messagerie).',
    Date.now(),
  );
}

/** SMS event → the first-only lifecycle marker it stamps on the send. */
const SMS_MARKER: Partial<
  Record<CampaignEventType, 'deliveredAt' | 'repliedAt' | 'unsubscribedAt' | 'bouncedAt'>
> = {
  delivered: 'deliveredAt',
  sms_reply: 'repliedAt',
  unsubscribed: 'unsubscribedAt',
  blocked: 'unsubscribedAt',
  hard_bounce: 'bouncedAt',
  soft_bounce: 'bouncedAt',
};

/** A STOP (`unsubscribed`, or `blocked`, blacklisted at the provider) revokes the lead's SMS consent; a replay changes nothing, it finds the marker and the consent already set. */
export async function recordSmsEvent(
  ctx: MutationCtx,
  args: Omit<SmsEvent, 'channel'>,
): Promise<void> {
  // The message id first, it is precise; the phone as a fallback, as a STOP arrives with a fresh id that matches no send but always carries the recipient.
  let send = args.messageId
    ? await ctx.db
        .query('campaignSends')
        .withIndex('by_providerMessageId', (q) => q.eq('providerMessageId', args.messageId))
        .first()
    : null;
  const recipientDigits = args.recipient?.replace(/\D/g, '');
  // The latest send to that number: the one the person answers.
  if (!send && recipientDigits) {
    send = await ctx.db
      .query('campaignSends')
      .withIndex('by_smsRecipient', (q) => q.eq('smsRecipient', recipientDigits))
      .order('desc')
      .first();
  }
  if (!send) {
    console.warn(
      'SMS event: no campaignSend for',
      args.recipient ? `recipient ${args.recipient}` : `messageId ${args.messageId}`,
    );
    return;
  }

  await insertCampaignEventIfNew(ctx, {
    campaignId: send.campaignId,
    sendId: send._id,
    leadId: send.leadId,
    type: args.type,
    eventAt: args.eventAt,
  });

  // First-only lifecycle marker on the send, powering the SMS campaign metrics.
  const marker = SMS_MARKER[args.type];
  if (marker && send[marker] === undefined) {
    await ctx.db.patch(send._id, { [marker]: args.eventAt });
  }

  // Every SMS carries the STOP mention, so a STOP on any send is an opt-out, whatever the campaign's type.
  if (args.type !== 'unsubscribed' && args.type !== 'blocked') return;

  const lead = await ctx.db.get(send.leadId);
  if (!lead || lead.deletedAt !== undefined) return;
  if (!lead.marketingConsent.includes('sms')) return;

  // The channel goes, and each SMS type with it; the events, the audit entry and the workflows follow.
  await applyConsentChoice(
    ctx,
    lead,
    { channels: lead.marketingConsent.filter((channel) => channel !== 'sms') },
    { source: 'sms_stop' },
  );

  // So the opt-out is visible in the lead timeline.
  await insertSystemNote(
    ctx,
    lead._id,
    'Désinscription SMS : le contact a répondu STOP.',
    Date.now(),
  );
}
