import type { Doc } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { insertSystemNote } from '../leads/notes';
import { applyConsentChoice } from './choice';

/** Whether the contact's last word on SMS is a STOP: nobody writes to them there until they are in again. A STOP from before the consent events is read on the contact itself. */
export async function smsStopped(ctx: Pick<QueryCtx, 'db'>, lead: Doc<'leads'>): Promise<boolean> {
  if (lead.marketingConsent.includes('sms')) return false;
  const last = await ctx.db
    .query('consentEvents')
    .withIndex('by_lead', (q) => q.eq('leadId', lead._id))
    .order('desc')
    .filter((q) => q.eq(q.field('channel'), 'sms'))
    .first();
  if (last) return last.source === 'sms_stop';
  // A refusal without an event was carried over from another record of the number: a STOP, for all anyone knows.
  return lead.consentSource === 'sms_stop' || (lead.optedOut?.includes('sms') ?? false);
}

/** The trace of a STOP on a contact who has no SMS consent to lose. */
export async function insertStopEvent(ctx: MutationCtx, lead: Doc<'leads'>, at: number) {
  await ctx.db.insert('consentEvents', {
    leadId: lead._id,
    at,
    channel: 'sms',
    from: 'out',
    to: 'out',
    source: 'sms_stop',
  });
}

/** A STOP received: the channel goes and each SMS type with it; without a consent to withdraw the refusal is kept all the same, a person written to from their page may never have given one. Once per STOP. */
export async function recordSmsStop(ctx: MutationCtx, lead: Doc<'leads'>): Promise<void> {
  if (await smsStopped(ctx, lead)) return;
  const at = Date.now();
  if (lead.marketingConsent.includes('sms') || !lead.optedOut?.includes('sms')) {
    await applyConsentChoice(ctx, lead, { refused: ['sms'] }, { source: 'sms_stop' });
  } else {
    await insertStopEvent(ctx, lead, at);
  }
  // So the opt-out is visible in the lead timeline.
  await insertSystemNote(ctx, lead._id, 'Désinscription SMS : le contact a répondu STOP.', at);
}
