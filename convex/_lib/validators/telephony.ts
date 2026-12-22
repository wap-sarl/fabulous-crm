import { type Infer, v } from 'convex/values';

/** A telephony plugin once connected: its credentials and the token of the webhook it registered, all ciphertext (lib/security/crypto.ts), never sent to the browser. */
export const telephonySettingsValidator = v.object({
  // By the provider's credential keys (lib/telephony/types.ts).
  credentials: v.record(v.string(), v.string()),
  webhookToken: v.string(),
  // The provider's id of that webhook, to remove it at disconnection.
  webhookId: v.optional(v.string()),
  connectedAt: v.number(),
  connectedBy: v.optional(v.id('users')),
});

/** A finished call as every telephony plugin hands it to the core; times in ms. */
export const callEventValidator = v.object({
  id: v.string(),
  direction: v.union(v.literal('inbound'), v.literal('outbound')),
  // The other party's number, as the provider spells it.
  remoteNumber: v.optional(v.string()),
  // The login of the person who took or made the call: the CRM user of that email owns the activity.
  userEmail: v.optional(v.string()),
  answeredAt: v.optional(v.number()),
  endedAt: v.optional(v.number()),
  voicemail: v.boolean(),
  // Where to find the call at the provider (its recording behind the provider's login).
  link: v.optional(v.string()),
});
export type CallEvent = Infer<typeof callEventValidator>;

/** The last lead a user rang through « Appeler » at a number: several contacts can share one, and the provider's call comes back without saying which was meant. */
export const telephonyDialValidator = v.object({
  userId: v.id('users'),
  // phoneKey of the number rung.
  phone: v.string(),
  leadId: v.id('leads'),
  dialedAt: v.number(),
});
