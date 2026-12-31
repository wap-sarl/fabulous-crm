import { docOf } from '../../lib/shared/docs';
import { v } from 'convex/values';
import { paginationOptsValidator, paginationResultValidator } from 'convex/server';
import { employeeQuery, settingsQuery } from '../../_lib/auth';
import { propertyEntityTypeValidator } from '../../_lib/validators/properties';
import { isNotDeleted, sortByOrder } from '../../lib/shared/db';
import { loadPropertyDefinitions } from '../../lib/properties/definitions';

export const listDefinitions = employeeQuery({
  args: { entityType: v.optional(propertyEntityTypeValidator) },
  returns: v.array(docOf('propertyDefinitions')),
  handler: async (ctx, args) => {
    if (args.entityType) return await loadPropertyDefinitions(ctx, args.entityType);
    const all = await ctx.db.query('propertyDefinitions').collect();
    return all.filter(isNotDeleted).sort(sortByOrder);
  },
});

/** The contacts that share a value of a property being made unique, those of one value next to each other; `lead` is null for one the caller may not see. */
export const listUniqueClashes = settingsQuery({
  args: { definitionId: v.id('propertyDefinitions'), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      _id: v.id('leadUniqueValues'),
      value: v.string(),
      lead: v.union(
        v.object({
          _id: v.id('leads'),
          name: v.string(),
          email: v.union(v.string(), v.null()),
        }),
        v.null(),
      ),
    }),
  ),
  handler: async (ctx, { definitionId, paginationOpts }) => {
    const page = await ctx.db
      .query('leadUniqueValues')
      .withIndex('by_clash', (q) => q.eq('definitionId', definitionId).eq('clash', true))
      .paginate(paginationOpts);
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async ({ _id, value, leadId }) => {
          const lead = await ctx.db.get(leadId);
          return {
            _id,
            value,
            lead: lead && {
              _id: lead._id,
              name: `${lead.firstName} ${lead.lastName}`.trim(),
              email: lead.email ?? null,
            },
          };
        }),
      ),
    };
  },
});
