import type { EmailEvent, MessagingEvent } from '../../_lib/validators/messaging';
import type { MessageType } from '../../_lib/validators/crm';

/** One thing a provider asks for on its settings page; a secret is kept as ciphertext and never shown again, the rest can be changed while connected. */
interface MessagingField {
  key: string;
  label: string;
  secret: boolean;
  placeholder?: string;
  maxLength?: number;
  optional?: boolean;
}

/** A connected plugin as its own functions receive it: the fields in clear, and its webhooks' address and token. */
export interface MessagingConnection {
  credentials: Record<string, string>;
  /** The plugin's own address on this deployment: it may register it as is, or any path under it. */
  webhookUrl: string;
  webhookToken: string;
}

/** Sender identity used as the `From` for every outgoing email. */
export type EmailSender = { name: string; email: string };

export type EmailMessage = {
  to: { email: string; name?: string }[];
  subject: string;
  htmlContent: string;
  attachment?: { name: string; content: string }; // content = base64
};

/** A send never throws for an answer of the provider: the refusal comes back as it was given. */
export type SendResult = { ok: boolean; status: number; error?: string; messageId?: string };

/** What a plugin tagged `email-provider` brings. */
interface EmailProvider {
  send(
    connection: MessagingConnection,
    message: EmailMessage & { sender: EmailSender },
  ): Promise<SendResult>;
  /** Templates kept at the provider, sent by their id: absent when it has none. */
  templates?: {
    isValidId(id: string): boolean;
    send(
      connection: MessagingConnection,
      message: {
        to: EmailMessage['to'];
        sender: EmailSender;
        templateId: string;
        params: Record<string, string>;
      },
    ): Promise<SendResult>;
  };
  /** The events the provider kept, one page at a time, to replay those a missing webhook lost. */
  history?(
    connection: MessagingConnection,
    page: { days: number; offset: number },
  ): Promise<{ events: EmailEvent[]; skipped: number; nextOffset: number | null }>;
  /** How many days back `history` can go. */
  historyDays?: number;
}

/** What a plugin tagged `sms-provider` brings. */
interface SmsProvider {
  /** `recipient` is international, digits only. `content` carries the opt-out line (lib/sms/stop.ts), whose `[STOP_CODE]` the provider replaces with its own code. */
  send(
    connection: MessagingConnection,
    message: { recipient: string; content: string; type: MessageType },
  ): Promise<SendResult>;
}

/** What a messaging plugin brings (lib/plugins/registry.ts): the core owns the settings page, the webhook route, the campaigns and the choice of a provider, the plugin only speaks to its API. */
export interface MessagingProvider {
  label: string;
  fields: readonly MessagingField[];
  /** Checks the credentials by registering the plugin's webhooks; safe to run again. Refuses `messaging_credentials_invalid` when the provider does. */
  connect(connection: MessagingConnection): Promise<void>;
  /** Removes those webhooks; one already gone is not an error. */
  disconnect(connection: MessagingConnection): Promise<void>;
  /** A webhook call: not authentic when it does not prove `webhookToken`; authentic, the events it reports, none for one the core has no use for. */
  readWebhook(
    connection: MessagingConnection,
    request: { headers: Headers; url: URL; body: unknown },
  ): Promise<{ authentic: false } | { authentic: true; events: MessagingEvent[] }>;
  email?: EmailProvider;
  sms?: SmsProvider;
}
