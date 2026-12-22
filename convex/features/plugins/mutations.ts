import { v } from 'convex/values';
import { settingsMutation } from '../../_lib/auth';
import { setInstalled } from '../../lib/plugins/install';

const installedValidator = v.object({ installed: v.array(v.string()) });

/** The plugin's functions, pages and public routes open; its data, kept through an uninstall, is back as it was. */
export const installPlugin = settingsMutation({
  args: { key: v.string() },
  returns: installedValidator,
  handler: async (ctx, args) => await setInstalled(ctx, ctx.userId, args.key, true),
});

/** The plugin's functions refuse, its entries disappear and its public routes answer 404; its data stays. */
export const uninstallPlugin = settingsMutation({
  args: { key: v.string() },
  returns: installedValidator,
  handler: async (ctx, args) => await setInstalled(ctx, ctx.userId, args.key, false),
});
