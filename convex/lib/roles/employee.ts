import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';

/** The live employee behind an auth id, for the functions an action calls: it has a session and no db. */
export async function employeeOf(ctx: Pick<QueryCtx, 'db'>, authId: string): Promise<Doc<'users'>> {
  const user = await ctx.db
    .query('users')
    .withIndex('by_authId', (q) => q.eq('authId', authId))
    .first();
  if (user?.type !== 'employee' || user.deletedAt !== undefined) {
    throw new Error('Unauthorized: employees only');
  }
  return user;
}
