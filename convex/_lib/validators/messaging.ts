import { type Infer, v } from 'convex/values';
import { campaignEventTypeValidator } from './crm';

/** A messaging plugin once connected: what its settings page asked for, the secrets as ciphertext (lib/security/crypto.ts), and the token its webhooks are signed with, never sent to the browser. */
export const messagingConnectionValidator = v.object({
  // By the provider's field keys (lib/messaging/types.ts).
  credentials: v.record(v.string(), v.string()),
  webhookToken: v.string(),
  connectedAt: v.number(),
  // Absent when the connection was made from the command line.
  connectedBy: v.optional(v.id('users')),
});

/** What became of an e-mail or a SMS, as every messaging plugin hands it to the core; times in ms. */
const emailEventValidator = v.object({
  channel: v.literal('email'),
  messageId: v.string(),
  // The address written to: an unsubscribe is of an address, and not every e-mail has a send.
  recipient: v.optional(v.string()),
  type: campaignEventTypeValidator,
  eventAt: v.number(),
  url: v.optional(v.string()),
  reason: v.optional(v.string()),
});
const smsEventValidator = v.object({
  channel: v.literal('sms'),
  // An inbound reply can carry an id of its own, that no send knows: the recipient finds the send then.
  messageId: v.optional(v.string()),
  recipient: v.optional(v.string()),
  // `unsubscribed` and `blocked` are opt-outs: they revoke the SMS consent.
  type: campaignEventTypeValidator,
  eventAt: v.number(),
});
export const messagingEventValidator = v.union(emailEventValidator, smsEventValidator);
export type EmailEvent = Infer<typeof emailEventValidator>;
export type SmsEvent = Infer<typeof smsEventValidator>;
export type MessagingEvent = Infer<typeof messagingEventValidator>;
