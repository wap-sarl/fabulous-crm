import { v } from 'convex/values';
import { internalMutation } from '../../_generated/server';
import { setInstalled } from '../../lib/plugins/install';

/** « Installer » from the command line. */
export const install = internalMutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    await setInstalled(ctx, undefined, key, true);
    return null;
  },
});
