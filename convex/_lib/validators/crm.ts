import { type Infer, v } from 'convex/values';
import { z } from 'zod';
import { leadFilterArgs } from './filters';
import {
  addressValidator,
  firstAndLastNameValidator,
  logsValidator,
  softDeleteValidator,
} from './shared';
import { customPropertiesValidator, propertyValueValidator } from './properties';
import { leadDedupeValidator } from './duplicates';

/** Marketing consent channels a lead can opt into. */
export const marketingConsentChannelValidator = v.union(
  v.literal('email'),
  v.literal('sms'),
  v.literal('telephone_canvassing'),
  v.literal('postal'),
);

/** Where a consent change came from. */
export const consentSourceValidator = v.union(
  v.literal('crm'),
  v.literal('public_link'),
  v.literal('import'),
  // SMS provider webhook: the lead replied STOP to a marketing SMS.
  v.literal('sms_stop'),
  // E-mail provider webhook: the lead used the provider's unsubscribe link or their mailbox's List-Unsubscribe button.
  v.literal('email_unsubscribe'),
  // The lead checked the GDPR box of a public capture form.
  v.literal('form'),
  // The lead chose on the preference centre (/consent/<token>), with their address kept as a hash.
  v.literal('preference_center'),
  // Two records of one person became one: what the merge kept of each.
  v.literal('merge'),
);

export const subscriptionStatusValidator = v.union(v.literal('in'), v.literal('out'));

/** A contact's explicit choice on one subscription type (validators/subscriptions.ts); a type without one follows its channel (`consent`) or stays in (`legitimate_interest`). */
export const leadSubscriptionValidator = v.object({
  typeId: v.id('subscriptionTypes'),
  status: subscriptionStatusValidator,
  source: consentSourceValidator,
  at: v.number(),
});

export const leadValidator = v.object({
  ...firstAndLastNameValidator.fields,
  ...logsValidator.fields,
  ...softDeleteValidator.fields,

  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  address: v.optional(addressValidator),

  // Presumed at creation (createLeadRecord), then changed by the person or an employee; presumed as long as there is no `consentSource`.
  marketingConsent: v.array(marketingConsentChannelValidator),
  // Channels the person said no to; a channel in neither array was never asked. Never in both.
  optedOut: v.optional(v.array(marketingConsentChannelValidator)),
  consentUpdatedAt: v.optional(v.number()),
  consentSource: v.optional(consentSourceValidator),
  // Persistent per-lead secret embedded in every marketing email's consent link.
  consentToken: v.string(),
  // The contact's explicit choices per subscription type (validators/subscriptions.ts); a type absent here follows its channel or its legal basis.
  subscriptions: v.optional(v.array(leadSubscriptionValidator)),

  comment: v.optional(v.string()),
  ownerIds: v.array(v.id('users')),
  companyId: v.optional(v.id('companies')),

  isRedFlagged: v.boolean(),
  // Right to object (RGPD): no score, no behavioural counters, the contact itself untouched.
  excludeFromProfiling: v.optional(v.boolean()),

  lifecycleStage: v.optional(v.string()),

  lastActivityAt: v.optional(v.number()),
  lastEmailOpenAt: v.optional(v.number()),
  emailOpenCount: v.optional(v.number()),
  lastEmailClickAt: v.optional(v.number()),
  emailClickCount: v.optional(v.number()),
  lastFormSubmissionAt: v.optional(v.number()),
  formSubmissionCount: v.optional(v.number()),
  lastPageViewAt: v.optional(v.number()),
  pageViewCount: v.optional(v.number()),
  // The last distinct paths the contact's browser visited, most recent last (validators/tracking.ts), for filters.
  visitedPages: v.optional(v.array(v.string())),
  leadScore: v.optional(v.number()),
  scoreBreakdown: v.optional(v.record(v.string(), v.number())),

  // Feeds the by_searchText index; the Triggers wrapper (_lib/functions.ts) stamps it on every write: never write it by hand.
  searchText: v.optional(v.string()),
  dedupe: v.optional(leadDedupeValidator),

  // Keyed by propertyDefinitions._id; optional so leads written before any property existed stay valid.
  customProperties: customPropertiesValidator,
});

export type Lead = Infer<typeof leadValidator>;
export type MarketingConsentChannel = Infer<typeof marketingConsentChannelValidator>;
export type ConsentSource = Infer<typeof consentSourceValidator>;
export type SubscriptionStatus = Infer<typeof subscriptionStatusValidator>;
export type LeadSubscription = Infer<typeof leadSubscriptionValidator>;

/** Campaigns whose recipients one campaign may leave out. */
export const EXCLUDED_CAMPAIGNS_MAX = 20;

/** A random share of the matching contacts: `size` of the `of` the creation page counted. */
export const campaignSampleValidator = v.object({ size: v.number(), of: v.number() });

/** Bytes of an inline HTML body, UTF-8: headroom under Convex's 1 MiB document cap for the campaign's other fields; a content A/B test stores both bodies on the row. */
export const HTML_BODY_MAX_BYTES = 800 * 1024;

export const campaignStatusValidator = v.union(
  // Written but not started: a scheduled send that was cancelled waits here for a new time, or for « Envoyer maintenant ».
  v.literal('draft'),
  // Waiting for `scheduledAt`, when `scheduledFnId` starts the preparation.
  v.literal('scheduled'),
  // The campaignSends are being materialized in scheduled batches (prepareCampaignBatch); 'sending' follows.
  v.literal('preparing'),
  v.literal('sending'),
  v.literal('sent'),
  v.literal('failed'),
  // Stopped by hand while sending: the sends still queued were cancelled, a resend re-queues them.
  v.literal('stopped'),
);

/** Channel a campaign targets. Absent on legacy rows = email. */
export const campaignChannelValidator = v.union(v.literal('email'), v.literal('sms'));

/** 'marketing' gates the recipients on consent; for SMS the provider is told too, and may apply its opt-out and quiet-hours rules. */
export const messageTypeValidator = v.union(v.literal('marketing'), v.literal('transactional'));

/** Left out on purpose: `marketingConsent` (a consent changes with its proof, never by a click on a link), `assignedTo` (a users id, not authorable in the composer) and `address` (composite). */
export const trackedLinkStandardFieldValidator = v.union(
  v.literal('firstName'),
  v.literal('lastName'),
  v.literal('email'),
  v.literal('phone'),
  v.literal('comment'),
  v.literal('isRedFlagged'),
);

export type TrackedLinkStandardField = Infer<typeof trackedLinkStandardFieldValidator>;

/** A click sets `value` on the lead property `target` names, then redirects or shows a closing page; `key` is the placeholder name, unique within the campaign. */
export const campaignTrackedLinkValidator = v.object({
  key: v.string(),
  label: v.string(),
  target: v.union(
    v.object({ kind: v.literal('standard'), field: trackedLinkStandardFieldValidator }),
    v.object({ kind: v.literal('custom'), propertyDefId: v.id('propertyDefinitions') }),
  ),
  value: propertyValueValidator,
  redirectUrl: v.optional(v.string()),
});

export type CampaignTrackedLink = Infer<typeof campaignTrackedLinkValidator>;

export const campaignVariantValidator = v.union(v.literal('A'), v.literal('B'));
export type CampaignVariant = Infer<typeof campaignVariantValidator>;

/** An A/B test on a custom e-mail: a share of the audience gets A or B, the rest waits for the window to close and receives the variant the metric prefers; A is the campaign's own subject and body. */
export const campaignAbTestValidator = v.object({
  kind: v.union(v.literal('subject'), v.literal('content')),
  subjectB: v.optional(v.string()),
  htmlBodyB: v.optional(v.string()),
  // Share of the recipients in the test, split in two; the rest is the holdout.
  splitPercent: v.number(),
  windowHours: v.number(),
  metric: v.union(v.literal('opens'), v.literal('clicks')),
  winner: v.optional(campaignVariantValidator),
  decidedAt: v.optional(v.number()),
  // `fallback`: neither variant had a send or a result, A went by default.
  decidedBy: v.optional(v.union(v.literal('result'), v.literal('fallback'))),
});
export type CampaignAbTest = Infer<typeof campaignAbTestValidator>;

export const AB_SPLIT_MIN = 10;
export const AB_SPLIT_MAX = 50;
export const AB_WINDOW_HOURS_MAX = 72;
export const abSplitPercentSchema = z.number().int().min(AB_SPLIT_MIN).max(AB_SPLIT_MAX);
export const abWindowHoursSchema = z.number().int().min(1).max(AB_WINDOW_HOURS_MAX);
/** A year ahead at most: further is a typo. */
export const SCHEDULE_HORIZON_MS = 366 * 24 * 3_600_000;

/** The figures of a campaign page that are one per send: each counts the sends carrying the stamp of its name, `pending` and `skipped` those in that status. */
export const CAMPAIGN_STAT_KEYS = [
  'pending',
  'skipped',
  'delivered',
  'opened',
  'clicked',
  'replied',
  'unsubscribed',
  'bounced',
] as const;
export type CampaignStatKey = (typeof CAMPAIGN_STAT_KEYS)[number];

const campaignVariantStatsValidator = v.object({
  sent: v.number(),
  opened: v.number(),
  clicked: v.number(),
});
export type CampaignVariantStats = Infer<typeof campaignVariantStatsValidator>;

/** What the sends of a campaign add up to, kept by the campaignSends trigger (lib/campaigns/stats.ts) so the page reads no send; `sentByHour` buckets `sentAt` by hour start (epoch ms, as a string) for the chart. */
export const campaignStatsValidator = v.object({
  ...(Object.fromEntries(CAMPAIGN_STAT_KEYS.map((key) => [key, v.number()])) as Record<
    CampaignStatKey,
    ReturnType<typeof v.number>
  >),
  sentByHour: v.record(v.string(), v.number()),
  // The sends of each variant of an A/B test and what they earned; absent when the campaign has none.
  variants: v.optional(v.record(v.string(), campaignVariantStatsValidator)),
});
export type CampaignStats = Infer<typeof campaignStatsValidator>;

/** One of the rows the counters of a campaign are spread over, so that concurrent provider events do not all write one document; a row holds changes, not totals, and may go below zero. */
export const campaignStatShardValidator = v.object({
  campaignId: v.id('campaigns'),
  shard: v.number(),
  stats: campaignStatsValidator,
});

export const campaignValidator = v.object({
  ...logsValidator.fields,
  ...softDeleteValidator.fields,
  name: v.string(),
  // Set only for an email campaign sent from a template kept at its provider.
  providerTemplateId: v.optional(v.string()),
  // Set when the email is authored in the CRM; the {{ params.x }} placeholders are substituted per recipient at send time.
  subject: v.optional(v.string()),
  htmlBody: v.optional(v.string()),
  // Plain text; the {{ params.x }} placeholders are substituted per recipient at send time.
  smsBody: v.optional(v.string()),
  // Marketing vs transactional category. Absent on legacy rows = marketing.
  messageType: v.optional(messageTypeValidator),
  // The subscription the campaign writes under: its recipients are the contacts in on it (the filter carries the rule); absent on a transactional one or a legacy row.
  subscriptionTypeId: v.optional(v.id('subscriptionTypes')),
  // The CRM template the e-mail was loaded from, for its usage figures; the content is a copy, edited freely.
  templateId: v.optional(v.id('emailTemplates')),
  // Chosen channel. Optional so pre-channel campaigns still validate (= email).
  channel: v.optional(campaignChannelValidator),
  // Tracked links authored in the composer (snapshot, like subject/htmlBody).
  trackedLinks: v.optional(v.array(campaignTrackedLinkValidator)),
  // The provider the campaign goes through, resends included: `smtp` or a messaging plugin's key; absent on a campaign older than the choice, which takes the default.
  provider: v.optional(v.string()),
  // Legacy, read by nothing: moved to `provider` and `providerTemplateId` by migrations:moveCampaignProviders.
  emailProvider: v.optional(v.string()),
  brevoTemplateId: v.optional(v.number()),
  status: campaignStatusValidator,
  // Code of the refusal that failed the campaign during preparation (extensions), if any.
  failureReason: v.optional(v.string()),
  // The recipients' filter, kept until the campaign starts: resolved at that moment, not when it was written.
  filter: v.optional(v.object(leadFilterArgs)),
  // When a scheduled campaign starts, and the scheduled call that starts it, cancelled by a reschedule.
  scheduledAt: v.optional(v.number()),
  scheduledFnId: v.optional(v.id('_scheduled_functions')),
  // The drain's next call, so a chain that broke is seen and started again (`restartStuckDrains`).
  drainFnId: v.optional(v.id('_scheduled_functions')),
  // Each recipient is sent at the hour of the day they open most, within the day that follows the start.
  sendTimeOptimized: v.optional(v.boolean()),
  abTest: v.optional(campaignAbTestValidator),
  // Contacts with a send in these campaigns are no recipients; the share of the matches kept, drawn at preparation.
  excludeCampaignIds: v.optional(v.array(v.id('campaigns'))),
  sample: v.optional(campaignSampleValidator),
  totalCount: v.number(),
  sentCount: v.number(),
  failedCount: v.number(),
  // Which sends the counters hold: 'all', or those created up to that time while a count runs; absent on a campaign older than the counters, which the trigger leaves alone until it is counted.
  statsCountedThrough: v.optional(v.union(v.literal('all'), v.number())),
  // When the purge dropped the tracked links of this closed campaign; it leaves the purge's range with it, and comes back on a resend.
  linksPurgedAt: v.optional(v.number()),
});

export type Campaign = Infer<typeof campaignValidator>;
export type CampaignStatus = Infer<typeof campaignStatusValidator>;
export type CampaignChannel = Infer<typeof campaignChannelValidator>;
export type MessageType = Infer<typeof messageTypeValidator>;

export const campaignSendStatusValidator = v.union(
  v.literal('pending'),
  v.literal('sent'),
  v.literal('failed'),
  v.literal('skipped_no_email'),
  v.literal('skipped_no_phone'),
  // Still queued when the campaign was stopped.
  v.literal('cancelled'),
);

export const campaignSendValidator = v.object({
  campaignId: v.id('campaigns'),
  leadId: v.id('leads'),
  email: v.optional(v.string()),
  // Recipient phone (E.164-ish) for SMS campaigns; absent for email sends.
  phone: v.optional(v.string()),
  // International, no `+`: the recipient a provider's SMS webhooks name, so an inbound STOP finds its lead (`by_smsRecipient`).
  smsRecipient: v.optional(v.string()),
  // Placeholder values substituted into the message ({{ params.x }}).
  params: v.record(v.string(), v.string()),
  status: campaignSendStatusValidator,
  // A or B in the test group, nothing in the holdout, which receives the winner.
  variant: v.optional(campaignVariantValidator),
  // Not before this time: the drain takes the pending sends that are due (`by_campaign_status_sendAt`).
  sendAt: v.optional(v.number()),
  // The send at its provider, `<provider>:<its id>` (lib/messaging/providers.ts): what its webhooks name.
  providerMessageId: v.optional(v.string()),
  // Legacy, read by nothing: moved to `providerMessageId` by migrations:moveSendMessageIds.
  brevoMessageId: v.optional(v.string()),
  error: v.optional(v.string()),
  sentAt: v.optional(v.number()),
  // First time the recipient opened the email (provider webhook).
  openedAt: v.optional(v.number()),
  // First click on any link: a tracked /l/<token> link or, for email, any URL the provider's click tracking reports.
  clickedAt: v.optional(v.number()),
  // First-only stamps from the provider's SMS webhook: `sentAt` above means accepted by the provider, `deliveredAt` reached the handset.
  deliveredAt: v.optional(v.number()),
  repliedAt: v.optional(v.number()),
  unsubscribedAt: v.optional(v.number()),
  bouncedAt: v.optional(v.number()),
});

export type CampaignSend = Infer<typeof campaignSendValidator>;
export type CampaignSendStatus = Infer<typeof campaignSendStatusValidator>;

/** The providers' webhook events plus our own; 'link_click' is kept apart from the provider's 'clicked' so both coexist when its click tracking rewrites the same URLs. */
export const campaignEventTypeValidator = v.union(
  v.literal('delivered'),
  v.literal('opened'),
  // Provider click tracking: any URL in the email.
  v.literal('clicked'),
  // Our per-recipient /l/<token> tracked links.
  v.literal('link_click'),
  v.literal('hard_bounce'),
  v.literal('soft_bounce'),
  v.literal('spam'),
  v.literal('unsubscribed'),
  v.literal('blocked'),
  v.literal('invalid'),
  v.literal('error'),
  // SMS 'replied' webhook status.
  v.literal('sms_reply'),
);

/** An append-only log: every occurrence is kept, repeat opens and clicks included, unlike the first-only `openedAt`/`clickedAt` stamps on the send. */
export const campaignEventValidator = v.object({
  campaignId: v.id('campaigns'),
  sendId: v.id('campaignSends'),
  leadId: v.id('leads'),
  type: campaignEventTypeValidator,
  // The provider's event timestamp (ms) when given, else our receive time.
  eventAt: v.number(),
  // 'clicked': the clicked URL as reported by the provider.
  url: v.optional(v.string()),
  // 'link_click': key/label of the campaign tracked link.
  linkKey: v.optional(v.string()),
  linkLabel: v.optional(v.string()),
  // Bounces/blocked/error: the provider's reason string.
  reason: v.optional(v.string()),
});

export type CampaignEvent = Infer<typeof campaignEventValidator>;
export type CampaignEventType = Infer<typeof campaignEventTypeValidator>;

/** The per-recipient secret behind a tracked link, one row per send and link; the public GET /l/<token> route resolves it by `by_token`, and `clickedAt` is stamped on the first click only. */
export const campaignLinkTokenValidator = v.object({
  token: v.string(),
  campaignId: v.id('campaigns'),
  sendId: v.id('campaignSends'),
  leadId: v.id('leads'),
  // `key` of the campaign's tracked link this token belongs to.
  linkKey: v.string(),
  clickedAt: v.optional(v.number()),
  // Named tracking: the hash of the one-time value the last click put in the landing URL, and until when it holds.
  identifyHash: v.optional(v.string()),
  identifyUntil: v.optional(v.number()),
});

export type CampaignLinkToken = Infer<typeof campaignLinkTokenValidator>;

/** A lead has many notes, unlike its single `comment`; `createdBy` is the author and the pinned ones come first in the UI. */
export const leadNoteValidator = v.object({
  ...logsValidator.fields,
  ...softDeleteValidator.fields,
  leadId: v.id('leads'),
  content: v.string(),
  isPinned: v.boolean(),
});

export type LeadNote = Infer<typeof leadNoteValidator>;
