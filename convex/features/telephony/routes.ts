import type { HttpRouter } from 'convex/server';
import { internal } from '../../_generated/api';
import { httpAction } from '../../_generated/server';
import { pluginTelephony } from '../../lib/plugins/registry';
import { decryptSecret } from '../../lib/security/crypto';

const PREFIX = '/webhooks/telephony/';

export function registerTelephonyRoutes(http: HttpRouter): void {
  // `/webhooks/telephony/<plugin>`: the webhook a telephony plugin registered at its connection. 404 while it is not connected, 401 for a body the provider did not sign with that webhook's token, 200 for anything authentic, recorded only while the plugin is installed: providers retry the rest and end up disabling the webhook, which a reinstall would not bring back.
  http.route({
    pathPrefix: PREFIX,
    method: 'POST',
    handler: httpAction(async (ctx, request) => {
      const plugin = new URL(request.url).pathname.slice(PREFIX.length);
      const provider = pluginTelephony(plugin);
      if (!provider) return new Response('Not found', { status: 404 });
      const { installed, settings } = await ctx.runQuery(
        internal.features.telephony.internal.pluginState,
        { plugin },
      );
      if (!settings) return new Response('Not found', { status: 404 });
      const body: unknown = await request.json().catch(() => null);
      const read = provider.readWebhook(body, await decryptSecret(settings.webhookToken));
      if (!read.authentic) return new Response('Unauthorized', { status: 401 });
      if (read.call && installed) {
        try {
          await ctx.runMutation(internal.features.telephony.internal.recordCall, {
            plugin,
            call: read.call,
          });
        } catch (e) {
          // A call the CRM cannot record is dropped, not refused: refusals end up disabling the webhook.
          console.error('[telephony] call not recorded', plugin, read.call.id, e);
        }
      }
      return new Response(null, { status: 200 });
    }),
  });
}
