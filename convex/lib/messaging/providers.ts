/** Imported from any runtime, so this must never import nodemailer, which is node-only: the SMTP transport lives in lib/email/smtp.ts. */

import { refusal } from '../../_lib/refusal';
import { type AppConfig, DEFAULT_ORGANIZATION_NAME } from '../../_lib/validators/appConfig';
import type { CampaignChannel } from '../../_lib/validators/crm';
import { messagingPlugins } from '../plugins/registry';
import { decryptSecret } from '../security/crypto';
import type { EmailSender, MessagingConnection, MessagingProvider } from './types';

/** The core's own way to send an e-mail; every other provider is a plugin, under its key. */
export const SMTP_PROVIDER = 'smtp';

export type SmtpSettings = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
};

/** The e-mail provider a send goes through, with its credentials in clear. */
export type ResolvedEmailProvider = { key: string; sender: EmailSender } & (
  | { smtp: SmtpSettings }
  | { email: NonNullable<MessagingProvider['email']>; connection: MessagingConnection }
);

/** Accepts the full config document as well as the validator type. */
type ConfigLike =
  | Pick<
      AppConfig,
      'email' | 'organizationName' | 'senderEmail' | 'senderName' | 'plugins' | 'messaging'
    >
  | null
  | undefined;

export type ProviderOption = { key: string; label: string; templates: boolean };

/** The address a messaging plugin's webhooks call. */
export const messagingWebhookUrl = (plugin: string) =>
  `${process.env.CONVEX_SITE_URL ?? ''}/webhooks/messaging/${plugin}`;

/** The providers that can send on a channel now: the plugins of the channel's tag, installed and connected, in the catalogue's order, then SMTP for e-mail once it has a host. Nothing is decrypted. */
export function usableProviders(cfg: ConfigLike, channel: CampaignChannel): ProviderOption[] {
  const usable: ProviderOption[] = messagingPlugins(channel)
    .filter(({ key }) => cfg?.plugins?.includes(key) && cfg.messaging?.[key])
    .map(({ key, provider }) => ({
      key,
      label: provider.label,
      templates: channel === 'email' && provider.email?.templates !== undefined,
    }));
  if (channel === 'email' && cfg?.email?.smtpHost) {
    usable.push({ key: SMTP_PROVIDER, label: 'SMTP', templates: false });
  }
  return usable;
}

/** The provider a send goes through. One that was chosen for it (`wanted`) is that one or none: a campaign never changes provider behind its author's back. Without a choice, the default of the settings, or the first that can send. */
export function pickProvider(
  cfg: ConfigLike,
  channel: CampaignChannel,
  wanted?: string,
): ProviderOption | null {
  const usable = usableProviders(cfg, channel);
  if (wanted) return usable.find((p) => p.key === wanted) ?? null;
  const preferred = channel === 'sms' ? cfg?.email?.smsProvider : cfg?.email?.provider;
  return usable.find((p) => p.key === preferred) ?? usable[0] ?? null;
}

const REQUIRED = {
  email: {
    code: 'email_provider_required',
    message:
      "Aucun fournisseur d'e-mail n'est prêt. Installez et connectez un plugin d'envoi, ou configurez SMTP dans Paramètres → E-mail & SMS.",
  },
  sms: {
    code: 'sms_provider_required',
    message:
      "Aucun fournisseur de SMS n'est prêt. Installez et connectez un plugin d'envoi de SMS dans Paramètres → Plugins.",
  },
} as const;

/** What a channel without a provider answers, for a send that is recorded rather than refused. */
export const providerRequired = (channel: CampaignChannel): string => REQUIRED[channel].message;

/** The provider of a channel, or the refusal: a campaign never leaves for one that is silently missing. */
export function requireProvider(
  cfg: ConfigLike,
  channel: CampaignChannel,
  wanted?: string,
): ProviderOption {
  const option = pickProvider(cfg, channel, wanted);
  if (option) return option;
  throw refusal(REQUIRED[channel].code, {
    message: wanted
      ? `Le fournisseur « ${wanted} » choisi pour cet envoi n’est plus connecté.`
      : REQUIRED[channel].message,
  });
}

/** Who an e-mail comes from. The name is the sender name of the settings, else the environment's, else the organisation's, else the product's; a blank one counts as missing, so the From header never carries an empty name. */
function senderOf(cfg: ConfigLike): EmailSender {
  const name = [cfg?.senderName, process.env.EMAIL_SENDER_NAME, cfg?.organizationName]
    .map((candidate) => candidate?.trim())
    .find(Boolean);
  return {
    name: name ?? DEFAULT_ORGANIZATION_NAME,
    email: cfg?.senderEmail || process.env.EMAIL_SENDER_EMAIL || 'noreply@example.com',
  };
}

async function connectionOf(cfg: ConfigLike, key: string): Promise<MessagingConnection> {
  return await openConnection(key, cfg!.messaging![key]!);
}

/** A stored connection with its secrets in clear, as the plugin's functions take it. */
export async function openConnection(
  plugin: string,
  stored: { credentials: Record<string, string>; webhookToken: string },
): Promise<MessagingConnection> {
  const credentials: Record<string, string> = {};
  for (const [key, value] of Object.entries(stored.credentials)) {
    credentials[key] = await decryptSecret(value);
  }
  return {
    credentials,
    webhookUrl: messagingWebhookUrl(plugin),
    webhookToken: await decryptSecret(stored.webhookToken),
  };
}

export async function resolveEmailProvider(
  cfg: ConfigLike,
  wanted?: string,
): Promise<ResolvedEmailProvider | null> {
  const option = pickProvider(cfg, 'email', wanted);
  if (!option) return null;
  const { key } = option;
  const sender = senderOf(cfg);
  if (key === SMTP_PROVIDER) {
    const email = cfg!.email!;
    return {
      key,
      sender,
      smtp: {
        host: email.smtpHost!,
        port: email.smtpPort ?? 587,
        secure: email.smtpSecure ?? false,
        user: email.smtpUser ?? '',
        pass: email.smtpPass ? await decryptSecret(email.smtpPass) : '',
      },
    };
  }
  const plugin = messagingPlugins('email').find((p) => p.key === key)!;
  return { key, sender, email: plugin.provider.email!, connection: await connectionOf(cfg, key) };
}

export async function resolveSmsProvider(cfg: ConfigLike, wanted?: string) {
  const option = pickProvider(cfg, 'sms', wanted);
  if (!option) return null;
  const plugin = messagingPlugins('sms').find((p) => p.key === option.key)!;
  return {
    key: option.key,
    sms: plugin.provider.sms!,
    connection: await connectionOf(cfg, option.key),
  };
}

/** A send's id at its provider, as `campaignSends.providerMessageId` keeps it: two providers may give the same id. */
export const providerMessageId = (plugin: string, messageId: string): string =>
  `${plugin}:${messageId}`;
