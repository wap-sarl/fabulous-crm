import { v } from 'convex/values';
import { internal } from '../../_generated/api';
import { internalMutation } from '../../_lib/functions';
import { hasClash, syncUniqueValue } from '../../lib/properties/unique';
import { isNotDeleted } from '../../lib/shared/db';

/** Contacts read, or rows deleted, per step. */
const UNIQUE_BATCH = 100;

/** Reads every contact's value of a property being made unique; the contacts written meanwhile are kept by the trigger. At the end the property is active, or blocked by the values contacts share. */
export const indexUniqueValues = internalMutation({
  args: {
    definitionId: v.id('propertyDefinitions'),
    // The check this step belongs to: one started since takes over.
    startedAt: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { definitionId, startedAt, cursor }) => {
    const def = await ctx.db.get(definitionId);
    if (def?.unique?.status !== 'checking' || def.unique.startedAt !== startedAt) return null;
    const page = await ctx.db.query('leads').paginate({ cursor, numItems: UNIQUE_BATCH });
    for (const lead of page.page) {
      if (!isNotDeleted(lead)) continue;
      await syncUniqueValue(ctx, lead._id, def, lead.customProperties?.[definitionId]);
    }
    if (page.isDone) {
      const status = (await hasClash(ctx, definitionId)) ? 'blocked' : 'active';
      await ctx.db.patch(definitionId, { unique: { status, startedAt } });
    } else {
      await ctx.scheduler.runAfter(0, internal.features.properties.internal.indexUniqueValues, {
        definitionId,
        startedAt,
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

/** Forgets the values of a property that is no longer unique, or is deleted. */
export const clearUniqueValues = internalMutation({
  args: { definitionId: v.id('propertyDefinitions') },
  returns: v.null(),
  handler: async (ctx, { definitionId }) => {
    // Unique again since: the rows are those of the new check.
    if ((await ctx.db.get(definitionId))?.unique) return null;
    const rows = await ctx.db
      .query('leadUniqueValues')
      .withIndex('by_value', (q) => q.eq('definitionId', definitionId))
      .take(UNIQUE_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === UNIQUE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.features.properties.internal.clearUniqueValues, {
        definitionId,
      });
    }
    return null;
  },
});
