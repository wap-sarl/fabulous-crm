import { refusal } from '../../_lib/refusal';
import type { CampaignEventType } from '../../_lib/validators/crm';
import type { MessagingEvent } from '../../_lib/validators/messaging';
import { sha256Base64Url, timingSafeEqual } from '../security/crypto';
import type { MessagingProvider, SendResult } from './types';

const API = 'https://api.brevo.com/v3';
const DEFAULT_SMS_SENDER = 'CRM';
const HISTORY_PAGE = 1000;

const headersOf = (apiKey: string) => ({
  accept: 'application/json',
  'content-type': 'application/json',
  'api-key': apiKey,
});

/** `opened` reports every open: `uniqueOpened` is left out on purpose, both would record a first open twice. */
const EMAIL_WEBHOOK_EVENTS = [
  'delivered',
  'opened',
  'click',
  'hardBounce',
  'softBounce',
  'spam',
  'unsubscribed',
  'blocked',
  'invalid',
  'error',
];

/** The account-level webhooks of a connection. The per-message `webUrl` never reports what a recipient sends back, so STOP needs one per type: Brevo files a SMS carrying « STOP au [STOP_CODE] » as marketing and reports its STOP there only. */
const WEBHOOKS = [
  { path: '/email', type: 'transactional', events: EMAIL_WEBHOOK_EVENTS },
  {
    path: '/sms',
    type: 'transactional',
    channel: 'sms',
    events: ['reply', 'unsubscribe', 'blacklisted'],
  },
  { path: '/sms', type: 'marketing', channel: 'sms', events: ['reply', 'unsubscribe'] },
] as const;

/** Brevo's payloads vary between snake_case and camelCase, and its statistics use the plural: every spelling is accepted; an unmapped event is acknowledged and dropped. */
const EMAIL_EVENT_TYPE: Record<string, CampaignEventType> = {
  delivered: 'delivered',
  opened: 'opened',
  unique_opened: 'opened',
  uniqueOpened: 'opened',
  click: 'clicked',
  clicks: 'clicked',
  hardBounces: 'hard_bounce',
  softBounces: 'soft_bounce',
  hard_bounce: 'hard_bounce',
  hardBounce: 'hard_bounce',
  soft_bounce: 'soft_bounce',
  softBounce: 'soft_bounce',
  spam: 'spam',
  complaint: 'spam',
  unsubscribed: 'unsubscribed',
  blocked: 'blocked',
  invalid: 'invalid',
  invalid_email: 'invalid',
  error: 'error',
};

/** `msg_status` of a SMS webhook, with the registration names (`unsubscribe`, `blacklisted`) that some payloads carry. */
const SMS_EVENT_TYPE: Record<string, CampaignEventType> = {
  delivered: 'delivered',
  replied: 'sms_reply',
  unsubscribed: 'unsubscribed',
  unsubscribe: 'unsubscribed',
  bl: 'blocked',
  blacklisted: 'blocked',
  hard_bounce: 'hard_bounce',
  soft_bounce: 'soft_bounce',
};

/** A reply that starts with STOP is an opt-out even when Brevo reports a plain reply, as it does for a transactional SMS. */
export function brevoSmsEventType(
  msgStatus: string,
  reply?: string,
): CampaignEventType | undefined {
  const type = SMS_EVENT_TYPE[msgStatus.toLowerCase()];
  return type === 'sms_reply' && reply && /^\s*stop\b/i.test(reply) ? 'unsubscribed' : type;
}

/** The secret of the per-message `webUrl`, which cannot send a header and so carries it in the address: derived one way, reading it in a log gives nothing on the account webhooks' token. */
const messageSecret = (webhookToken: string) => sha256Base64Url(`sms:${webhookToken}`);

async function post(apiKey: string, path: string, body: unknown): Promise<SendResult> {
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: headersOf(apiKey),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.text();
    console.error('Brevo API error:', path, response.status, error);
    return { ok: false, status: response.status, error };
  }
  const data = (await response.json().catch(() => ({}))) as { messageId?: string | number };
  return {
    ok: true,
    status: response.status,
    messageId: data.messageId !== undefined ? String(data.messageId) : undefined,
  };
}

type Webhook = { id: number; url: string };

async function listWebhooks(
  apiKey: string,
  { type, channel }: { type: string; channel?: string },
): Promise<Webhook[]> {
  const response = await fetch(
    `${API}/webhooks?type=${type}${channel ? `&channel=${channel}` : ''}`,
    { headers: headersOf(apiKey) },
  );
  const body = (await response.json().catch(() => ({}))) as { webhooks?: Webhook[]; code?: string };
  if (response.status === 401) throw refusal('messaging_credentials_invalid');
  // With no webhook at all Brevo answers this error, not an empty list.
  if (!response.ok && body.code !== 'document_not_found') {
    throw new Error(`Brevo GET /webhooks a échoué : ${JSON.stringify(body)}`);
  }
  return body.webhooks ?? [];
}

async function writeWebhook(
  apiKey: string,
  method: 'POST' | 'PUT' | 'DELETE',
  id?: number,
  body?: unknown,
) {
  const response = await fetch(`${API}/webhooks${id === undefined ? '' : `/${id}`}`, {
    method,
    headers: headersOf(apiKey),
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (response.ok || (method === 'DELETE' && response.status === 404)) return;
  throw new Error(`Brevo ${method} /webhooks a échoué : ${await response.text()}`);
}

async function removeWebhooks(apiKey: string, isOurs: (url: string) => boolean): Promise<void> {
  const ids = new Set<number>();
  for (const webhook of WEBHOOKS) {
    for (const { id, url } of await listWebhooks(apiKey, webhook)) if (isOurs(url)) ids.add(id);
  }
  for (const id of ids) await writeWebhook(apiKey, 'DELETE', id);
}

/** Whether `url` is `base` or a path under it: another deployment's address may start the same. */
const isUnder = (base: string) => (url: string) => url === base || url.startsWith(`${base}/`);

function readEmailEvent(body: unknown): MessagingEvent[] {
  const event = body as {
    event?: string;
    'message-id'?: string;
    email?: string;
    ts_epoch?: number; // ms
    ts_event?: number; // seconds
    link?: string;
    reason?: string;
  } | null;
  const type = event?.event ? EMAIL_EVENT_TYPE[event.event] : undefined;
  const messageId = event?.['message-id'];
  if (!event || !type || !messageId) return [];
  return [
    {
      channel: 'email',
      messageId,
      recipient: typeof event.email === 'string' ? event.email : undefined,
      type,
      eventAt:
        event.ts_epoch ?? (event.ts_event !== undefined ? event.ts_event * 1000 : Date.now()),
      url: event.link,
      reason: event.reason,
    },
  ];
}

function readSmsEvent(body: unknown): MessagingEvent[] {
  const event = body as {
    msg_status?: string;
    messageId?: number | string;
    // The recipient's phone, on inbound events (STOP, reply).
    to?: number | string;
    ts_event?: number; // seconds
    reply?: string;
  } | null;
  if (!event?.msg_status || (event.messageId === undefined && event.to === undefined)) return [];
  const type = brevoSmsEventType(
    event.msg_status,
    typeof event.reply === 'string' ? event.reply : undefined,
  );
  if (!type) return [];
  return [
    {
      channel: 'sms',
      messageId: event.messageId !== undefined ? String(event.messageId) : undefined,
      recipient: event.to !== undefined ? String(event.to) : undefined,
      type,
      eventAt: typeof event.ts_event === 'number' ? event.ts_event * 1000 : Date.now(),
    },
  ];
}

/** The Brevo plugin: e-mail and SMS through one API key, its webhooks created at the connection and removed with it. */
export const brevoMessaging: MessagingProvider = {
  label: 'Brevo',
  fields: [
    { key: 'apiKey', label: 'Clé API', secret: true, placeholder: 'xkeysib-…' },
    {
      key: 'smsSender',
      label: 'Expéditeur des SMS (11 caractères au plus)',
      secret: false,
      placeholder: DEFAULT_SMS_SENDER,
      maxLength: 11,
      optional: true,
    },
  ],

  async connect({ credentials, webhookUrl, webhookToken }) {
    const apiKey = credentials.apiKey!;
    for (const webhook of WEBHOOKS) {
      const url = `${webhookUrl}${webhook.path}`;
      const existing = (await listWebhooks(apiKey, webhook)).find((w) => w.url === url);
      await writeWebhook(apiKey, existing ? 'PUT' : 'POST', existing?.id, {
        type: webhook.type,
        ...('channel' in webhook && { channel: webhook.channel }),
        description: 'Fabulous CRM',
        url,
        // In a header, never in the address: it would sit in proxy logs and in Brevo's listing.
        headers: [{ key: 'x-webhook-secret', value: webhookToken }],
        events: webhook.events,
      });
    }
    // Those registered before Brevo was a plugin point at routes this deployment no longer has: they get a 404.
    // A key may create webhooks without the right to delete them; that must not refuse the connection.
    try {
      await removeWebhooks(apiKey, isUnder(new URL('/webhooks/brevo', webhookUrl).href));
    } catch (e) {
      console.error('[messaging] old Brevo webhooks not removed', e);
    }
  },

  async disconnect({ credentials, webhookUrl }) {
    await removeWebhooks(credentials.apiKey!, isUnder(webhookUrl));
  },

  async readWebhook({ webhookToken }, { headers, url, body }) {
    const isSms = url.pathname.endsWith('/sms');
    const header = headers.get('x-webhook-secret');
    const query = isSms ? url.searchParams.get('secret') : null;
    const authentic =
      (!!header && timingSafeEqual(header, webhookToken)) ||
      (!!query && timingSafeEqual(query, await messageSecret(webhookToken)));
    if (!authentic) return { authentic: false };
    return { authentic: true, events: isSms ? readSmsEvent(body) : readEmailEvent(body) };
  },

  email: {
    send: ({ credentials }, message) =>
      post(credentials.apiKey!, '/smtp/email', {
        sender: message.sender,
        to: message.to,
        subject: message.subject,
        htmlContent: message.htmlContent,
        ...(message.attachment && { attachment: [message.attachment] }),
      }),
    templates: {
      isValidId: (id) => /^[1-9]\d{0,14}$/.test(id),
      // Brevo substitutes the `{{ params.x }}` of the template itself.
      send: ({ credentials }, { to, sender, templateId, params }) =>
        post(credentials.apiKey!, '/smtp/email', {
          sender,
          to,
          templateId: Number(templateId),
          params,
        }),
    },
    historyDays: 90,
    async history({ credentials }, { days, offset }) {
      const response = await fetch(
        `${API}/smtp/statistics/events?days=${days}&limit=${HISTORY_PAGE}&offset=${offset}&sort=asc`,
        { headers: headersOf(credentials.apiKey!) },
      );
      if (!response.ok) {
        throw new Error(`Brevo GET /smtp/statistics/events a échoué : ${await response.text()}`);
      }
      const { events: rows = [] } = (await response.json()) as {
        events?: {
          event: string;
          messageId: string;
          email?: string;
          date: string;
          link?: string;
          reason?: string;
        }[];
      };
      const events = rows.flatMap((row) => {
        const type = EMAIL_EVENT_TYPE[row.event];
        if (!type) return [];
        return [
          {
            channel: 'email' as const,
            messageId: row.messageId,
            recipient: row.email,
            type,
            eventAt: Date.parse(row.date),
            url: row.link,
            reason: row.reason,
          },
        ];
      });
      return {
        events,
        skipped: rows.length - events.length,
        nextOffset: rows.length >= HISTORY_PAGE ? offset + HISTORY_PAGE : null,
      };
    },
  },

  sms: {
    async send({ credentials, webhookUrl, webhookToken }, { recipient, content, type }) {
      return await post(credentials.apiKey!, '/transactionalSMS/sms', {
        sender: credentials.smsSender || DEFAULT_SMS_SENDER,
        recipient,
        content,
        type,
        webUrl: `${webhookUrl}/sms?secret=${await messageSecret(webhookToken)}`,
      });
    },
  },
};
