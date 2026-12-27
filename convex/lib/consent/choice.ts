import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import type {
  ConsentSource,
  LeadSubscription,
  MarketingConsentChannel,
  SubscriptionStatus,
} from '../../_lib/validators/crm';
import { isSubscribed } from '../../_lib/validators/subscriptions';
import { computeChanges, logAudit } from '../audit/log';
import { dispatchWorkflowTrigger } from '../workflows/dispatch';
import { loadActiveSubscriptionTypes } from './types';

/** What a person decided, in one of three shapes: the channels they keep, a choice per type, or nothing at all. */
export type ConsentChoice = {
  channels?: MarketingConsentChannel[];
  types?: { typeId: Id<'subscriptionTypes'>; status: SubscriptionStatus }[];
  unsubscribeAll?: boolean;
  /** Channels refused outright, recorded even when the person never consented to them. */
  refused?: MarketingConsentChannel[];
};

/** Channel-by-channel changes as a choice: what is not named stays as it stands on the lead now, and each « out » is a refusal, whether or not they had consented. */
export function channelChanges(
  lead: Pick<Doc<'leads'>, 'marketingConsent'>,
  changes: { channel: MarketingConsentChannel; status: SubscriptionStatus }[],
): Pick<ConsentChoice, 'channels' | 'refused'> {
  const of = (status: SubscriptionStatus) =>
    changes.filter((change) => change.status === status).map((change) => change.channel);
  return { channels: [...new Set([...lead.marketingConsent, ...of('in')])], refused: of('out') };
}

/** Where a choice came from: `ipHash` for the person's own click, `userId` and `note` for one an employee recorded. */
export type ConsentOrigin = {
  source: ConsentSource;
  ipHash?: string;
  userId?: Id<'users'>;
  note?: string;
  at?: number;
};

type Standing = Pick<Doc<'leads'>, 'marketingConsent' | 'subscriptions' | 'optedOut'>;
export const ALL_CHANNELS: MarketingConsentChannel[] = [
  'email',
  'sms',
  'telephone_canvassing',
  'postal',
];
type Change = {
  typeId?: Id<'subscriptionTypes'>;
  channel?: MarketingConsentChannel;
  from: SubscriptionStatus;
  to: SubscriptionStatus;
};

const status = (on: boolean): SubscriptionStatus => (on ? 'in' : 'out');

/** What changed between two standings: each channel joined or left, each active type the person is now in or out on. */
function diffConsent(
  before: Standing,
  after: Standing,
  types: Doc<'subscriptionTypes'>[],
): Change[] {
  const changes: Change[] = [];
  const channels = new Set([...before.marketingConsent, ...after.marketingConsent]);
  for (const channel of channels) {
    const from = status(before.marketingConsent.includes(channel));
    const to = status(after.marketingConsent.includes(channel));
    if (from !== to) changes.push({ channel, from, to });
  }
  // A refusal by someone who never consented: no status changes, the event is the proof of it.
  for (const channel of after.optedOut ?? []) {
    if (!before.optedOut?.includes(channel) && !before.marketingConsent.includes(channel)) {
      changes.push({ channel, from: 'out', to: 'out' });
    }
  }
  for (const type of types) {
    const from = status(isSubscribed(before, type));
    const to = status(isSubscribed(after, type));
    if (from !== to) changes.push({ typeId: type._id, from, to });
  }
  return changes;
}

/** The standing a choice leaves: a channel refused takes each of its types with it, a type joined brings its channel along, a type refused stands alone. */
function standingAfter(
  lead: Standing,
  choice: ConsentChoice,
  types: Doc<'subscriptionTypes'>[],
  origin: ConsentOrigin,
  at: number,
): Standing {
  const entries = new Map<Id<'subscriptionTypes'>, LeadSubscription>(
    (lead.subscriptions ?? []).map((s) => [s.typeId, s]),
  );
  const set = (typeId: Id<'subscriptionTypes'>, next: SubscriptionStatus) =>
    entries.set(typeId, { typeId, status: next, source: origin.source, at });
  let channels = [...lead.marketingConsent];

  if (choice.unsubscribeAll) {
    channels = [];
    for (const entry of entries.values()) set(entry.typeId, 'out');
    for (const type of types) set(type._id, 'out');
  }
  if (choice.channels || choice.refused) {
    const kept = new Set(choice.channels ?? channels);
    for (const channel of choice.refused ?? []) kept.delete(channel);
    for (const type of types) {
      if (channels.includes(type.channel) && !kept.has(type.channel)) set(type._id, 'out');
    }
    channels = [...kept];
  }
  for (const { typeId, status: next } of choice.types ?? []) {
    const type = types.find((t) => t._id === typeId);
    if (!type) continue;
    // A channel refused in the same choice wins over a type of it left on.
    if (next === 'in' && choice.refused?.includes(type.channel)) continue;
    set(typeId, next);
    if (next === 'in' && !channels.includes(type.channel)) channels.push(type.channel);
  }
  // Every channel left or refused, less the ones joined.
  const out = new Set([
    ...(lead.optedOut ?? []),
    ...lead.marketingConsent,
    ...(choice.refused ?? []),
    ...(choice.unsubscribeAll ? ALL_CHANNELS : []),
  ]);
  return {
    marketingConsent: channels,
    subscriptions: [...entries.values()],
    optedOut: [...out].filter((channel) => !channels.includes(channel)),
  };
}

/** A person's choice applied to their record: the lead patched, one event per change kept for good, the audit entry and the workflows told; nothing written when nothing changed. */
export async function applyConsentChoice(
  ctx: MutationCtx,
  lead: Doc<'leads'>,
  choice: ConsentChoice,
  origin: ConsentOrigin,
): Promise<{ changed: boolean }> {
  const at = origin.at ?? Date.now();
  const types = await loadActiveSubscriptionTypes(ctx);
  const after = standingAfter(lead, choice, types, origin, at);
  const changes = diffConsent(lead, after, types);
  const entriesChanged =
    JSON.stringify(lead.subscriptions ?? []) !== JSON.stringify(after.subscriptions);
  if (changes.length === 0 && !entriesChanged) return { changed: false };

  await ctx.db.patch(lead._id, {
    marketingConsent: after.marketingConsent,
    subscriptions: after.subscriptions,
    optedOut: after.optedOut,
    consentUpdatedAt: at,
    consentSource: origin.source,
    updatedAt: at,
    ...(origin.userId && { updatedBy: origin.userId }),
  });
  if (changes.length === 0) return { changed: false };

  await recordConsentChanges(ctx, lead._id, changes, origin, at);
  // Re-submitting the same channels changes nothing worth reporting.
  const channelChanges = computeChanges(lead, { marketingConsent: after.marketingConsent });
  if (channelChanges) {
    await logAudit({
      ctx,
      userId: origin.userId,
      entityType: 'lead',
      entityId: lead._id,
      action: 'update',
      metadata: { source: origin.source, changes: channelChanges },
    });
  }
  await dispatchWorkflowTrigger(ctx, lead._id, {
    type: 'consent_updated',
    typeIds: changes.flatMap((change) => (change.typeId ? [change.typeId] : [])),
  });
  return { changed: true };
}

type ConsentHistory = {
  last: Map<MarketingConsentChannel, SubscriptionStatus>;
  /** The contact came from a form, whose events start at the creation: a channel without one was never asked. */
  complete: boolean;
};

/** Where a contact's last word on each channel stands, among their last events: withdrawn when that word is « out », a withdrawal later reversed is none. */
async function lastWordOnChannels(ctx: MutationCtx, lead: Doc<'leads'>): Promise<ConsentHistory> {
  const events = await ctx.db
    .query('consentEvents')
    .withIndex('by_lead', (q) => q.eq('leadId', lead._id))
    .order('desc')
    .take(WITHDRAWALS_LOOKBACK);
  const last = new Map<MarketingConsentChannel, SubscriptionStatus>();
  for (const event of events) {
    if (event.channel && !last.has(event.channel)) last.set(event.channel, event.to);
  }
  return {
    last,
    complete: lead.consentSource === 'form' || events.some((event) => event.source === 'form'),
  };
}

// A person changes their mind a few times, not hundreds: the withdrawals are among their last events.
const WITHDRAWALS_LOOKBACK = 200;

/** Whether a record withdrew a channel it lacks: it is marked opted out, its last word on it says so, or, for a withdrawal from before the events existed, its consent changed after the other record's grant. */
function withdrew(
  record: Doc<'leads'>,
  history: ConsentHistory,
  other: Doc<'leads'>,
  channel: MarketingConsentChannel,
): boolean {
  if (record.marketingConsent.includes(channel)) return false;
  // An opt-out backfilled from a send has no event.
  if (record.optedOut?.includes(channel)) return true;
  const word = history.last.get(channel);
  if (word !== undefined) return word === 'out';
  if (history.complete) return false;
  return (record.consentUpdatedAt ?? 0) > (other.consentUpdatedAt ?? 0);
}

/** What one record keeps of the other's consent when two records of one person become one: a channel either holds unless the other withdrew it, the newer choice per type, and the changes as events the merge signs. Returns the fields to patch on the survivor, none when nothing changes. */
export async function mergeConsent(
  ctx: MutationCtx,
  survivor: Doc<'leads'>,
  absorbed: Doc<'leads'>,
): Promise<Partial<
  Pick<
    Doc<'leads'>,
    'marketingConsent' | 'subscriptions' | 'optedOut' | 'consentUpdatedAt' | 'consentSource'
  >
> | null> {
  const [mine, theirs] = await Promise.all([
    lastWordOnChannels(ctx, survivor),
    lastWordOnChannels(ctx, absorbed),
  ]);
  const marketingConsent = [
    ...new Set([...survivor.marketingConsent, ...absorbed.marketingConsent]),
  ].filter(
    (channel) =>
      !withdrew(survivor, mine, absorbed, channel) &&
      !withdrew(absorbed, theirs, survivor, channel),
  );
  const entries = new Map((survivor.subscriptions ?? []).map((s) => [s.typeId, s]));
  for (const theirs of absorbed.subscriptions ?? []) {
    const mine = entries.get(theirs.typeId);
    if (!mine || theirs.at > mine.at) entries.set(theirs.typeId, theirs);
  }
  const optedOut = [
    ...new Set([
      ...(survivor.optedOut ?? []),
      ...(absorbed.optedOut ?? []),
      ...survivor.marketingConsent,
      ...absorbed.marketingConsent,
    ]),
  ].filter((channel) => !marketingConsent.includes(channel));
  const after = { marketingConsent, subscriptions: [...entries.values()], optedOut };
  const changes = diffConsent(survivor, after, await loadActiveSubscriptionTypes(ctx));
  const entriesChanged =
    JSON.stringify(survivor.subscriptions ?? []) !== JSON.stringify(after.subscriptions);
  if (changes.length === 0 && !entriesChanged) return null;
  const at = Date.now();
  await recordConsentChanges(ctx, survivor._id, changes, { source: 'merge' }, at);
  return {
    ...after,
    ...(changes.length > 0 && { consentUpdatedAt: at, consentSource: 'merge' as const }),
  };
}

/** The consent a contact was created with, as events: what their first record says against nothing. */
export async function recordInitialConsent(
  ctx: MutationCtx,
  lead: Doc<'leads'>,
  origin: ConsentOrigin,
): Promise<void> {
  const types = await loadActiveSubscriptionTypes(ctx);
  const changes = diffConsent({ marketingConsent: [], subscriptions: [] }, lead, types);
  await recordConsentChanges(ctx, lead._id, changes, origin, origin.at ?? lead._creationTime);
}

async function recordConsentChanges(
  ctx: MutationCtx,
  leadId: Id<'leads'>,
  changes: Change[],
  origin: ConsentOrigin,
  at: number,
): Promise<void> {
  for (const change of changes) {
    await ctx.db.insert('consentEvents', {
      leadId,
      at,
      ...change,
      source: origin.source,
      ipHash: origin.ipHash,
      userId: origin.userId,
      note: origin.note,
    });
  }
}
