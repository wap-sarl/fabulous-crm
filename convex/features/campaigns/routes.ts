import type { HttpRouter } from 'convex/server';
import { httpAction } from '../../_generated/server';
import { internal } from '../../_generated/api';
import { randomToken, sha256Base64Url } from '../../lib/security/crypto';
import { LINK_GRANT_PARAM } from '../../_lib/validators/tracking';
import { clientIpOf, enforceRateLimit } from '../../lib/security/rateLimits';

/** Minimal French page for tracked-link responses (no-redirect thanks / 404). */
function htmlResponse(message: string, status: number): Response {
  const body = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fabulous CRM</title></head><body style="margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a"><p style="font-size:1.125rem;padding:0 1.5rem;text-align:center">${message}</p></body></html>`;
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

/** The click's one-time value as a query parameter of the landing URL, for the tracking script. */
function withLinkParam(url: string, grant: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set(LINK_GRANT_PARAM, grant);
    return u.toString();
  } catch {
    return url;
  }
}

export function registerCampaignsRoutes(http: HttpRouter): void {
  // The per-recipient tracked link is public by design: the token is the secret.
  http.route({
    pathPrefix: '/l/',
    method: 'GET',
    handler: httpAction(async (ctx, request) => {
      if (!(await enforceRateLimit(ctx, 'trackedLink', clientIpOf(request)))) {
        return htmlResponse('Trop de requêtes, réessayez dans un instant.', 429);
      }
      const token = new URL(request.url).pathname.slice('/l/'.length);
      // The link's own token never reaches the landing URL: a one-time value does, and only its hash is kept.
      const grant = randomToken();
      const result = token
        ? await ctx.runMutation(internal.features.campaigns.internal.handleTrackedLinkClick, {
            token,
            grantHash: await sha256Base64Url(grant),
          })
        : { found: false as const, redirectUrl: undefined };

      if (!result.found) return htmlResponse('Lien invalide ou expiré.', 404);
      if (result.redirectUrl) {
        const location = result.identify
          ? withLinkParam(result.redirectUrl, grant)
          : result.redirectUrl;
        return new Response(null, { status: 302, headers: { Location: location } });
      }
      return htmlResponse('Merci, vous pouvez fermer cet onglet.', 200);
    }),
  });
}
