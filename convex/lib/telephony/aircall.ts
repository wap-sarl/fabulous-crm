import { refusal } from '../../_lib/refusal';
import type { CallEvent } from '../../_lib/validators/telephony';
import { timingSafeEqual } from '../security/crypto';
import type { TelephonyProvider } from './types';

// The Aircall plugin (key `aircall`): its public API, https://developer.aircall.io. Basic auth with an API key of the Aircall company; 120 requests a minute.

const API = 'https://api.aircall.io/v1';
const TIMEOUT_MS = 10_000;
const WEBHOOK_NAME = 'Fabulous CRM';

async function aircallFetch(
  credentials: Record<string, string>,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const { apiId, apiToken } = credentials;
  if (!apiId || !apiToken) throw refusal('telephony_not_connected');
  return await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Basic ${btoa(`${apiId}:${apiToken}`)}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Aircall's answer to a key it does not know. */
const refusedKey = (response: Response) => response.status === 401 || response.status === 403;
const invalidKey = () =>
  refusal('telephony_credentials_invalid', { message: 'Aircall refuse cette clé API.' });

/** The Aircall user whose login is that email. Aircall's list has no email filter: the pages are walked. */
// ponytail: up to 20 pages of 50 users per dial; keep the id on the CRM user if a company outgrows that.
async function userIdOf(
  credentials: Record<string, string>,
  email: string,
): Promise<number | null> {
  const wanted = email.trim().toLowerCase();
  for (let page = 1; page <= 20; page++) {
    const response = await aircallFetch(credentials, `/users?per_page=50&page=${page}`);
    if (refusedKey(response)) throw invalidKey();
    if (!response.ok) throw new Error(`Aircall GET /users a échoué : ${response.status}`);
    const body = (await response.json()) as {
      users?: { id: number; email?: string }[];
      meta?: { next_page_link?: string | null };
    };
    const user = body.users?.find((u) => u.email?.trim().toLowerCase() === wanted);
    if (user) return user.id;
    if (!body.meta?.next_page_link) return null;
  }
  return null;
}

/** The parts of Aircall's call object read here; its timestamps are Unix seconds. */
interface AircallCall {
  id?: number | string;
  direction?: string;
  raw_digits?: string;
  answered_at?: number | null;
  ended_at?: number | null;
  voicemail?: string | null;
  // A page of Aircall's behind its login, not the recording's MP3 link, which lasts an hour.
  asset?: string | null;
  user?: { email?: string | null } | null;
}

const seconds = (value: number | null | undefined) =>
  typeof value === 'number' && value > 0 ? value * 1000 : undefined;
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

export const aircallTelephony: TelephonyProvider = {
  label: 'Aircall',
  credentials: [
    { key: 'apiId', label: 'API ID', placeholder: 'Aircall → Intégrations & API → Clés API' },
    { key: 'apiToken', label: 'API Token' },
  ],

  async connect(credentials, webhookUrl) {
    // A webhook of an earlier connection to this address goes: two would record each call twice (the replay check stops it, but Aircall would count every one).
    const listed = await aircallFetch(credentials, '/webhooks?per_page=50');
    if (refusedKey(listed)) throw invalidKey();
    if (!listed.ok) throw new Error(`Aircall GET /webhooks a échoué : ${listed.status}`);
    const { webhooks = [] } = (await listed.json()) as {
      webhooks?: { webhook_id: string; url: string }[];
    };
    for (const old of webhooks.filter((w) => w.url === webhookUrl)) {
      await aircallFetch(credentials, `/webhooks/${old.webhook_id}`, { method: 'DELETE' });
    }
    const created = await aircallFetch(credentials, '/webhooks', {
      method: 'POST',
      body: JSON.stringify({ custom_name: WEBHOOK_NAME, url: webhookUrl, events: ['call.ended'] }),
    });
    if (refusedKey(created)) throw invalidKey();
    if (!created.ok) throw new Error(`Aircall POST /webhooks a échoué : ${created.status}`);
    const { webhook } = (await created.json()) as {
      webhook: { webhook_id: string; token: string };
    };
    return { webhookId: webhook.webhook_id, webhookToken: webhook.token };
  },

  async disconnect(credentials, webhookId) {
    if (!webhookId) return;
    const response = await aircallFetch(credentials, `/webhooks/${webhookId}`, {
      method: 'DELETE',
    });
    if (!response.ok && response.status !== 404 && !refusedKey(response)) {
      throw new Error(`Aircall DELETE /webhooks a échoué : ${response.status}`);
    }
  },

  async dial(credentials, { email, to }) {
    const userId = await userIdOf(credentials, email);
    if (userId === null) {
      throw refusal('telephony_user_not_found', {
        message: `Aucun utilisateur Aircall n’a l’adresse ${email}.`,
      });
    }
    // The line the call goes out on: the user's default number, else the first one they have.
    const userResponse = await aircallFetch(credentials, `/users/${userId}`);
    if (refusedKey(userResponse)) throw invalidKey();
    if (!userResponse.ok)
      throw new Error(`Aircall GET /users/:id a échoué : ${userResponse.status}`);
    const { user } = (await userResponse.json()) as {
      user?: { default_number_id?: number | null; numbers?: { id: number }[] };
    };
    const numberId = user?.default_number_id ?? user?.numbers?.[0]?.id;
    if (numberId === undefined || numberId === null) {
      throw refusal('telephony_user_without_number', {
        message: `L’utilisateur Aircall ${email} n’a aucun numéro : attribuez-lui-en un dans Aircall.`,
      });
    }
    // Aircall Workspace (desktop) places the call at once: 204, or 405 while the user is unavailable, offline or on a call.
    const response = await aircallFetch(credentials, `/users/${userId}/calls`, {
      method: 'POST',
      body: JSON.stringify({ number_id: numberId, to }),
    });
    if (response.ok) return;
    if (response.status === 405) {
      throw refusal('telephony_user_unavailable', {
        message:
          'Aircall vous voit indisponible : ouvrez Aircall Workspace sur ordinateur, connectez-vous et passez-vous disponible, puis réessayez.',
      });
    }
    if (response.status === 400) {
      throw refusal('telephony_number_refused', {
        message: 'Aircall refuse ce numéro ou la ligne de l’utilisateur.',
      });
    }
    if (refusedKey(response)) throw invalidKey();
    throw new Error(`Aircall POST /users/:id/calls a échoué : ${response.status}`);
  },

  // { resource, event, timestamp, token, data }: the token is the webhook's, given at its creation.
  readWebhook(body, webhookToken) {
    const event = body as { event?: unknown; token?: unknown; data?: AircallCall } | null;
    if (typeof event?.token !== 'string' || !timingSafeEqual(event.token, webhookToken)) {
      return { authentic: false };
    }
    const data = event.data;
    if (event.event !== 'call.ended' || data?.id === undefined)
      return { authentic: true, call: null };
    const call: CallEvent = {
      id: String(data.id),
      direction: data.direction === 'inbound' ? 'inbound' : 'outbound',
      remoteNumber: text(data.raw_digits),
      userEmail: text(data.user?.email),
      answeredAt: seconds(data.answered_at),
      endedAt: seconds(data.ended_at),
      voicemail: !!data.voicemail,
      link: text(data.asset),
    };
    return { authentic: true, call };
  },
};
