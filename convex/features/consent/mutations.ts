import { v } from 'convex/values';
import { employeeMutation } from '../../_lib/auth';
import { refusal } from '../../_lib/refusal';
import {
  marketingConsentChannelValidator,
  subscriptionStatusValidator,
} from '../../_lib/validators/crm';
import { follows } from '../../_lib/validators/fields';
import { consentNoteSchema } from '../../_lib/validators/subscriptions';
import { applyConsentChoice, channelChanges } from '../../lib/consent/choice';

/** An employee records what the person told them (phone, paper, in person). Only the changes are sent, so a withdrawal that arrived meanwhile on another channel stands; granting anything takes a note saying how the consent was collected, the proof the organisation owes. */
export const updateLeadConsent = employeeMutation({
  args: {
    leadId: v.id('leads'),
    channels: v.array(
      v.object({ channel: marketingConsentChannelValidator, status: subscriptionStatusValidator }),
    ),
    types: v.array(
      v.object({ typeId: v.id('subscriptionTypes'), status: subscriptionStatusValidator }),
    ),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const lead = await ctx.db.get(args.leadId);
    if (!lead || lead.deletedAt != null) throw refusal('lead_not_found');
    const note = args.note?.trim() || undefined;
    const grants = [...args.channels, ...args.types].some((change) => change.status === 'in');
    if (grants && !note) throw refusal('consent_note_required');
    if (note && !follows(consentNoteSchema, note)) throw refusal('consent_note_too_long');

    await applyConsentChoice(
      ctx,
      lead,
      { ...channelChanges(lead, args.channels), types: args.types },
      { source: 'crm', userId: ctx.userId, note },
    );
    return null;
  },
});
