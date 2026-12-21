import type { CallEvent } from '../../_lib/validators/telephony';

/** One credential a provider asks for at connection, a secret kept as ciphertext. */
interface TelephonyCredential {
  key: string;
  label: string;
  placeholder?: string;
}

/** What a telephony plugin brings (lib/plugins/registry.ts): the core owns the button, the webhook route, the settings and the call activity, the provider only speaks to its API. Credentials are passed in clear, by the keys it declared. */
export interface TelephonyProvider {
  label: string;
  credentials: readonly TelephonyCredential[];
  /** Checks the credentials by registering the webhook that sends finished calls to `webhookUrl` (a previous one to the same address replaced); refuses `telephony_credentials_invalid` when the provider does. */
  connect(
    credentials: Record<string, string>,
    webhookUrl: string,
  ): Promise<{ webhookId?: string; webhookToken: string }>;
  /** Removes that webhook; a webhook already gone is not an error. */
  disconnect(credentials: Record<string, string>, webhookId: string | undefined): Promise<void>;
  /** Puts `to` (E.164) in the app of the provider's user whose login is `email`, where they start the call. */
  dial(credentials: Record<string, string>, call: { email: string; to: string }): Promise<void>;
  /** A webhook body: not authentic when its token is not `webhookToken`; authentic, the finished call it reports, or null for any other event. */
  readWebhook(
    body: unknown,
    webhookToken: string,
  ): { authentic: false } | { authentic: true; call: CallEvent | null };
}
