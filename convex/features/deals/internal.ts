import { v } from 'convex/values';
import { internalQuery } from '../../_generated/server';

/** Whether a pipeline, or one stage of it, holds a live deal: whoever asks, since the caller may not see them all. */
export const holdsDeals = internalQuery({
  args: { pipelineId: v.id('pipelines'), stageKey: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { pipelineId, stageKey }) => {
    const deal = await ctx.db
      .query('deals')
      .withIndex('by_pipeline_stage', (q) => {
        const pipeline = q.eq('pipelineId', pipelineId);
        return stageKey === undefined ? pipeline : pipeline.eq('stageKey', stageKey);
      })
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .first();
    return deal !== null;
  },
});
