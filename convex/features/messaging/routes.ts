import type { HttpRouter } from 'convex/server';
import { internal } from '../../_generated/api';
import { httpAction } from '../../_generated/server';
import { openConnection, providerMessageId } from '../../lib/messaging/providers';
import { pluginMessaging } from '../../lib/plugins/registry';

const PREFIX = '/webhooks/messaging/';

export function registerMessagingRoutes(http: HttpRouter): void {
  // `/webhooks/messaging/<plugin>/…`: the webhooks a messaging plugin registered at its connection. 404 unless it is installed and connected, 401 for a call that does not prove its token, 200 for anything authentic: a provider may retry the rest for ever.
  http.route({
    pathPrefix: PREFIX,
    method: 'POST',
    handler: httpAction(async (ctx, request) => {
      const url = new URL(request.url);
      const plugin = url.pathname.slice(PREFIX.length).split('/')[0] ?? '';
      const provider = pluginMessaging(plugin);
      if (!provider) return new Response('Not found', { status: 404 });
      const { installed, connection } = await ctx.runQuery(
        internal.features.messaging.internal.pluginState,
        { plugin },
      );
      if (!installed || !connection) return new Response('Not found', { status: 404 });
      const read = await provider.readWebhook(await openConnection(plugin, connection), {
        headers: request.headers,
        url,
        body: await request.json().catch(() => null),
      });
      if (!read.authentic) return new Response('Unauthorized', { status: 401 });
      if (read.events.length > 0) {
        await ctx.runMutation(internal.features.campaigns.internal.recordProviderEvents, {
          events: read.events.map((event) =>
            event.messageId === undefined
              ? event
              : { ...event, messageId: providerMessageId(plugin, event.messageId) },
          ),
        });
      }
      return new Response(null, { status: 200 });
    }),
  });
}
