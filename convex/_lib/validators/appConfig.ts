import { retentionConfigValidator } from './retention';
import { trackingConfigValidator } from './tracking';
import { type Infer, v } from 'convex/values';
import { z } from 'zod';
import { slugOf } from '../text';
import { connectorConfigValidator } from './connectors';
import { attachmentsConfigValidator } from './attachments';
import { lifecycleConfigValidator } from './lifecycle';
import { notificationChannelSettingsValidator } from './notifications';
import { messagingConnectionValidator } from './messaging';
import { telephonySettingsValidator } from './telephony';

/** A custom OIDC issuer: `providerId` rides in the callback path and must never change; only the invite-only gate of convex/auth.ts decides who signs in. */
export const ssoProviderValidator = v.object({
  providerId: v.string(), // stable slug — the OAuth callback path segment
  label: v.string(), // button label, e.g. "Mon organisation"
  issuerUrl: v.string(), // discovery base; `${issuerUrl}/.well-known/openid-configuration`
  clientId: v.string(),
  clientSecret: v.string(), // SECRET — server-side token exchange only
  scopes: v.array(v.string()), // e.g. ['openid', 'email', 'profile']
  enabled: v.boolean(),
});

export type SsoProvider = Infer<typeof ssoProviderValidator>;

export const MAX_SSO_PROVIDER_ID_LENGTH = 64;

/** The id of a sign-in provider as the callback path carries it: lowercase ASCII words joined by hyphens, as `slugOf` writes them. */
export const ssoProviderIdSchema = z
  .string()
  .max(MAX_SSO_PROVIDER_ID_LENGTH)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** The id a label or a typed text gives: its slug, cut at the longest an id can be. */
export function ssoProviderIdOf(text: string): string {
  return slugOf(text).slice(0, MAX_SSO_PROVIDER_ID_LENGTH).replace(/-+$/, '');
}

/** `id` is the Better Auth provider key and the OAuth callback slug; `clientSecret` never reaches the browser, the public config query only says `configured`. */
export const socialProviderConfigValidator = v.object({
  id: v.string(), // 'google' | 'microsoft' | 'github' | 'linkedin'
  clientId: v.string(),
  clientSecret: v.string(), // SECRET — server-side token exchange only
  enabled: v.boolean(),
});

export type SocialProviderConfig = Infer<typeof socialProviderConfigValidator>;

/** The sending settings of the core: SMTP, and which provider each channel goes through when nobody chose (lib/messaging/providers.ts). The plugins keep their own connection in `messaging`. */
const emailConfigValidator = v.object({
  // `smtp` or the key of a plugin tagged `email-provider`; absent, the first that can send.
  provider: v.optional(v.string()),
  // The key of a plugin tagged `sms-provider`; absent, the first that can send.
  smsProvider: v.optional(v.string()),
  // Legacy, read by nothing: from before Brevo was a plugin, emptied by migrations:moveToMessagingPlugins; dropped once every deployment ran it.
  brevoApiKey: v.optional(v.string()),
  brevoWebhookSecret: v.optional(v.string()),
  brevoSmsSender: v.optional(v.string()),
  smtpHost: v.optional(v.string()),
  smtpPort: v.optional(v.number()),
  smtpSecure: v.optional(v.boolean()), // true => 465 implicit TLS; false => STARTTLS
  smtpUser: v.optional(v.string()),
  smtpPass: v.optional(v.string()), // SECRET
});

export type EmailConfig = Infer<typeof emailConfigValidator>;

/** A singleton: the setup wizard creates it (convex/setup/mutations.ts), or convex/seed/bootstrapConfig.ts backfills it on an existing deployment. */
export const DEFAULT_TIMEZONE = 'Europe/Paris';
/** What a deployment without a name goes by: the product's, as `PRODUCT_NAME` in src/lib/brand.ts. */
export const DEFAULT_ORGANIZATION_NAME = 'Fabulous CRM';
/** The hour, in that time zone, at which each person is told of their tasks due today. */
export const DEFAULT_TASKS_DUE_HOUR = 8;
/** An IANA name the runtime knows; the browser and the server agree on them. */
export const timezoneSchema = z.string().refine((name) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
});

/** What the browser read of the uploaded logo: its type says whether a mail client can show it, its proportions size it there; an SVG without a size has none. */
export const logoImageValidator = v.object({
  contentType: v.string(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
});
export const logoImageSchema = z.object({
  contentType: z.string().regex(/^image\/[\w.+-]+$/),
  width: z.int().positive().optional(),
  height: z.int().positive().optional(),
});

export const appConfigValidator = v.object({
  setupCompletedAt: v.optional(v.number()),
  organizationName: v.string(),
  // The organisation's time zone (IANA), where a scheduled campaign's time is read; absent means Europe/Paris.
  timezone: v.optional(v.string()),
  // The hour of that time zone at which the daily « tasks due today » notification is produced; absent means 08:00.
  tasksDueHour: v.optional(v.number()),
  appUrl: v.string(), // canonical origin, no trailing slash
  senderEmail: v.string(),
  senderName: v.string(),
  // Optional so older config docs stay valid under strict schemaValidation; the browser sees resolved URLs, never the storage ids.
  logoStorageId: v.optional(v.id('_storage')),
  logoImage: v.optional(logoImageValidator),
  faviconStorageId: v.optional(v.id('_storage')),
  // The `--primary` accent as a `#rrggbb` string; unset, theme.css decides, and the derived shades are computed client-side.
  primaryColor: v.optional(v.string()),
  auth: v.object({
    magicLinkEnabled: v.boolean(),
    // Both lists are optional so older config docs stay valid under strict schemaValidation: read them as `?? []`.
    ssoProviders: v.optional(v.array(ssoProviderValidator)),
    socialProviders: v.optional(v.array(socialProviderConfigValidator)),
  }),
  // Optional so older config docs stay valid; absent, readers fall back to the env vars.
  email: v.optional(emailConfigValidator),
  lifecycle: v.optional(lifecycleConfigValidator),
  attachments: v.optional(attachmentsConfigValidator),
  lists: v.optional(v.object({ maxDynamicLists: v.optional(v.number()) })),
  // How long deleted records, events and the audit journal are kept (validators/retention.ts).
  retention: v.optional(retentionConfigValidator),
  // Web tracking: the script's switch, anonymous or named, the views' retention (validators/tracking.ts).
  tracking: v.optional(trackingConfigValidator),
  // The deployment's own OAuth apps for connectors; absent, the environment may supply managed ones (lib/connectors/oauth.ts).
  connectors: v.optional(v.array(connectorConfigValidator)),
  // The installed plugins' keys (validators/plugins.ts); strings, so that a key the catalogue drops leaves the row valid.
  plugins: v.optional(v.array(v.string())),
  // What each plugin's notification channel is set to, by channel key (validators/notifications.ts).
  notificationChannels: v.optional(v.record(v.string(), notificationChannelSettingsValidator)),
  // The connection of each telephony plugin, by plugin key (validators/telephony.ts).
  telephony: v.optional(v.record(v.string(), telephonySettingsValidator)),
  // The connection of each messaging plugin, by plugin key (validators/messaging.ts).
  messaging: v.optional(v.record(v.string(), messagingConnectionValidator)),
  updatedAt: v.number(),
  updatedBy: v.optional(v.id('users')),
});

export type AppConfig = Infer<typeof appConfigValidator>;
