import type { QueryCtx } from '../../_generated/server';
import { isPluginKey, type PluginKey, PLUGINS, pluginsTagged } from '../../_lib/validators/plugins';
import { landingPagesHaveData, publishedPageUrls } from '../landingPages/plugin';
import { brevoMessaging } from '../messaging/brevo';
import type { MessagingProvider } from '../messaging/types';
import { discordChannel } from '../notifications/channels/discord';
import type { NotificationChannel } from '../notifications/channels/index';
import { slackChannel } from '../notifications/channels/slack';
import { aircallTelephony } from '../telephony/aircall';
import type { TelephonyProvider } from '../telephony/types';

// What the server brings for each plugin of the catalogue, under its key: the core reads this, by tag, and never names a plugin.

/** What a plugin contributes beyond its own functions and pages. */
export interface PluginContribution {
  /** The channel of a plugin tagged `discussion-channel`: on the notifications page while the plugin is installed. */
  channel?: NotificationChannel;
  /** Whether live data of the plugin exists: a deployment from before the catalogue keeps the plugins whose data it holds. */
  hasData?: (ctx: Pick<QueryCtx, 'db'>) => Promise<boolean>;
  /** The public addresses an uninstall closes, up to `limit` and one more when there are more: what the confirmation names. */
  publicUrls?: (ctx: Pick<QueryCtx, 'db'>, limit: number) => Promise<string[]>;
  /** The provider of a plugin tagged `telephony`: « Appeler » and the calls it records while the plugin is installed and connected. */
  telephony?: TelephonyProvider;
  /** The provider of a plugin tagged `email-provider`, `sms-provider` or both, with the part of each tag: what sends while the plugin is installed and connected. */
  messaging?: MessagingProvider;
}

/** One entry per key of the catalogue: a key without one does not compile. */
export const PLUGIN_REGISTRY: Record<PluginKey, PluginContribution> = {
  'landing-pages': { hasData: landingPagesHaveData, publicUrls: publishedPageUrls },
  slack: { channel: slackChannel },
  discord: { channel: discordChannel },
  aircall: { telephony: aircallTelephony },
  brevo: { messaging: brevoMessaging },
};

export const pluginContribution = (key: PluginKey): PluginContribution => PLUGIN_REGISTRY[key];

/** The channels the plugins bring, in the catalogue's order: those of the plugins tagged as a discussion channel. A tagged plugin without a channel is a mistake of the registry, said at load. */
export function pluginChannels(): NotificationChannel[] {
  return pluginsTagged('discussion-channel').map((plugin) => {
    const channel = PLUGIN_REGISTRY[plugin.key as PluginKey].channel;
    if (!channel)
      throw new Error(`plugin ${plugin.key} is tagged discussion-channel but brings no channel`);
    return channel;
  });
}

/** The keys of the catalogue, for a walk over every plugin. */
export const pluginKeys = (): PluginKey[] => PLUGINS.map((plugin) => plugin.key);

/** The telephony provider of a plugin, or null when the key is no telephony plugin of the catalogue. */
export function pluginTelephony(key: string): TelephonyProvider | null {
  const plugin = pluginsTagged('telephony').find((p) => p.key === key);
  return plugin ? (PLUGIN_REGISTRY[plugin.key as PluginKey].telephony ?? null) : null;
}

/** The plugins that send on a channel, in the catalogue's order. */
export function messagingPlugins(
  channel: 'email' | 'sms',
): { key: PluginKey; provider: MessagingProvider }[] {
  return pluginsTagged(channel === 'email' ? 'email-provider' : 'sms-provider').flatMap(
    (plugin) => {
      const key = plugin.key as PluginKey;
      const provider = PLUGIN_REGISTRY[key].messaging;
      return provider?.[channel] ? [{ key, provider }] : [];
    },
  );
}

/** The messaging provider of a plugin, or null when the key is no messaging plugin of the catalogue. */
export function pluginMessaging(key: string): MessagingProvider | null {
  return isPluginKey(key) ? (PLUGIN_REGISTRY[key].messaging ?? null) : null;
}
