import { v } from 'convex/values';
import { internalQuery } from '../../_generated/server';

/** Whether a stage holds a live lead: whoever asks, since the caller may not see them all. */
export const stageHoldsLeads = internalQuery({
  args: { stage: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { stage }) => {
    const lead = await ctx.db
      .query('leads')
      .withIndex('by_lifecycleStage', (q) => q.eq('lifecycleStage', stage))
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .first();
    return lead !== null;
  },
});
