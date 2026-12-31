import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import type {
  DuplicateReason,
  ImportMatchReason,
  LeadDedupe,
} from '../../_lib/validators/duplicates';
import type { Address } from '../../_lib/validators/shared';
import { isNotDeleted } from '../shared/db';
import { deleteListMember, insertListMember } from '../leadLists/members';
import { normalizeSearchText } from '../leads/search';
import { profilingExcluded } from '../leads/signals';

const NAME_MAX_DISTANCE = 2;
const NAME_MIN_LENGTH = 6;
/** Candidates read per index per lead — bounds a scan step whatever the data. */
const CANDIDATE_LIMIT = 100;

const REASON_WEIGHT: Record<DuplicateReason, number> = {
  email: 3,
  phone: 3,
  name_postal: 2,
  same_name: 1,
  similar_name: 1,
};

/** E.164 (`+33612345678`) via libphonenumber (FR default), else the bare digits when long enough. */
export function phoneKey(phone: string | undefined): string | undefined {
  if (!phone?.trim()) return undefined;
  const parsed = parsePhoneNumberFromString(phone, 'FR');
  if (parsed?.isValid()) return parsed.number;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8 ? digits : undefined;
}

const squash = (s: string) => normalizeSearchText(s).replace(/\s+/g, '');

function nameKey(firstName: string, lastName: string): string {
  return `${squash(lastName)}|${squash(firstName)}`;
}

function postalKey(postalCode: string | undefined): string | undefined {
  const key = (postalCode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key || undefined;
}

/** The whole address, normalized: two are equal only when every part is. None without a street, a postal code and a city. */
function addressKey(address: Address | undefined): string | undefined {
  if (!address) return undefined;
  const street = normalizeSearchText(`${address.streetNumber} ${address.street}`);
  const postal = postalKey(address.postalCode);
  const city = normalizeSearchText(address.city);
  if (!normalizeSearchText(address.street) || !postal || !city) return undefined;
  const country = address.country.trim().toUpperCase();
  return [street, normalizeSearchText(address.line2 ?? ''), postal, city, country].join('|');
}

/** The digits of the first live `rpps` property filled in; a definition is only read for a value that has the shape of one. */
export async function rppsKey(
  ctx: Pick<QueryCtx, 'db'>,
  customProperties: Doc<'leads'>['customProperties'],
): Promise<string | undefined> {
  for (const [id, value] of Object.entries(customProperties ?? {})) {
    if (typeof value !== 'string') continue;
    const digits = value.replace(/\D/g, '');
    if (!/^1\d{10}$/.test(digits)) continue;
    const defId = ctx.db.normalizeId('propertyDefinitions', id);
    const def = defId && (await ctx.db.get(defId));
    if (def && isNotDeleted(def) && def.type === 'rpps') return digits;
  }
  return undefined;
}

/** Blocking key: the first three letters of the normalized last name. */
function nameBlock(lastName: string): string | undefined {
  const last = squash(lastName);
  return last.length >= 2 ? last.slice(0, 3) : undefined;
}

/** An unset key is omitted, not `undefined`: Convex rejects `undefined` inside nested objects, and the leads trigger compares the object as stored. */
export function dedupeKeys(
  lead: Pick<Doc<'leads'>, 'firstName' | 'lastName' | 'phone' | 'address'>,
  rpps?: string,
): LeadDedupe {
  const keys: LeadDedupe = { name: nameKey(lead.firstName, lead.lastName) };
  const phone = phoneKey(lead.phone);
  if (phone) keys.phone = phone;
  const block = nameBlock(lead.lastName);
  if (block) keys.block = block;
  const postal = postalKey(lead.address?.postalCode);
  if (postal) keys.postal = postal;
  if (rpps) keys.rpps = rpps;
  return keys;
}

/** Levenshtein distance, giving up (returns max + 1) once `max` is exceeded. */
export function levenshtein(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export interface DedupeIdentity extends LeadDedupe {
  email?: string;
}

/** Why `a` and `b` may be the same person, and how strongly. Empty ⇒ unrelated. */
export function compareIdentities(
  a: DedupeIdentity,
  b: DedupeIdentity,
): { reasons: DuplicateReason[]; score: number } {
  const reasons: DuplicateReason[] = [];
  if (a.email && b.email && a.email === b.email) reasons.push('email');
  if (a.phone && b.phone && a.phone === b.phone) reasons.push('phone');
  if (a.name === b.name) {
    if (a.postal && b.postal && a.postal === b.postal) reasons.push('name_postal');
    else reasons.push('same_name');
  } else if (
    Math.min(a.name.length, b.name.length) >= NAME_MIN_LENGTH &&
    levenshtein(a.name, b.name, NAME_MAX_DISTANCE) <= NAME_MAX_DISTANCE
  ) {
    reasons.push('similar_name');
  }
  return { reasons, score: reasons.reduce((sum, r) => sum + REASON_WEIGHT[r], 0) };
}

export function identityOf(lead: Doc<'leads'>): DedupeIdentity {
  return { ...(lead.dedupe ?? dedupeKeys(lead)), email: lead.email };
}

export async function findDuplicateCandidates(
  ctx: QueryCtx | MutationCtx,
  identity: DedupeIdentity,
  excludeId?: Id<'leads'>,
): Promise<Doc<'leads'>[]> {
  const seen = new Set<string>();
  const out: Doc<'leads'>[] = [];
  const add = (rows: Doc<'leads'>[]) => {
    for (const row of rows) {
      if (row._id === excludeId || seen.has(row._id) || !isNotDeleted(row)) continue;
      seen.add(row._id);
      out.push(row);
    }
  };
  if (identity.email) {
    add(
      await ctx.db
        .query('leads')
        .withIndex('by_email', (q) => q.eq('email', identity.email))
        .take(CANDIDATE_LIMIT),
    );
  }
  if (identity.phone) {
    add(
      await ctx.db
        .query('leads')
        .withIndex('by_dedupe_phone', (q) => q.eq('dedupe.phone', identity.phone))
        .take(CANDIDATE_LIMIT),
    );
  }
  if (identity.block) {
    add(
      await ctx.db
        .query('leads')
        .withIndex('by_dedupe_block', (q) => q.eq('dedupe.block', identity.block))
        .take(CANDIDATE_LIMIT),
    );
  }
  return out;
}

/** The contact an import row is, whatever its email: the same RPPS, else exactly the same name at exactly the same address. A close name, a shared postal code or phone prove nothing, and two different RPPS are two people. */
export async function findExactMatch(
  ctx: QueryCtx | MutationCtx,
  row: Pick<Doc<'leads'>, 'firstName' | 'lastName' | 'address' | 'customProperties'>,
): Promise<{ lead: Doc<'leads'>; reasons: ImportMatchReason[] } | null> {
  const rpps = await rppsKey(ctx, row.customProperties);
  if (rpps) {
    const rows = await ctx.db
      .query('leads')
      .withIndex('by_dedupe_rpps', (q) => q.eq('dedupe.rpps', rpps))
      .take(CANDIDATE_LIMIT);
    const lead = rows.find(isNotDeleted);
    if (lead) return { lead, reasons: ['rpps'] };
  }
  const address = addressKey(row.address);
  if (!address || !squash(row.firstName) || !squash(row.lastName)) return null;
  const namesakes = await ctx.db
    .query('leads')
    .withIndex('by_dedupe_name', (q) => q.eq('dedupe.name', nameKey(row.firstName, row.lastName)))
    .take(CANDIDATE_LIMIT);
  for (const lead of namesakes) {
    if (!isNotDeleted(lead) || addressKey(lead.address) !== address) continue;
    const other = rpps && (await rppsKey(ctx, lead.customProperties));
    if (other && other !== rpps) continue;
    return { lead, reasons: ['name_address'] };
  }
  return null;
}

/** Rows re-pointed per table per call; a full batch reschedules itself. */
const REPOINT_BATCH = 200;

/** Rows leave the `by_lead` index range as they are patched, so no cursor is needed; list memberships are deduplicated against the survivor's own. */
export async function repointLeadRows(
  ctx: MutationCtx,
  absorbedId: Id<'leads'>,
  survivorId: Id<'leads'>,
): Promise<{ moreLeft: boolean }> {
  let moreLeft = false;
  const full = (n: number) => {
    if (n >= REPOINT_BATCH) moreLeft = true;
  };

  const notes = await ctx.db
    .query('leadNotes')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of notes) await ctx.db.patch(row._id, { leadId: survivorId });
  full(notes.length);

  const activities = await ctx.db
    .query('activities')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of activities) await ctx.db.patch(row._id, { leadId: survivorId });
  full(activities.length);

  const deals = await ctx.db
    .query('deals')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of deals) await ctx.db.patch(row._id, { leadId: survivorId });
  full(deals.length);

  const runs = await ctx.db
    .query('workflowRuns')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of runs) await ctx.db.patch(row._id, { leadId: survivorId });
  full(runs.length);

  const history = await ctx.db
    .query('lifecycleStageHistory')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of history) await ctx.db.patch(row._id, { leadId: survivorId });
  full(history.length);

  const sends = await ctx.db
    .query('campaignSends')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const send of sends) {
    await ctx.db.patch(send._id, { leadId: survivorId });
    const tokens = await ctx.db
      .query('campaignLinkTokens')
      .withIndex('by_send', (q) => q.eq('sendId', send._id))
      .collect();
    for (const token of tokens) await ctx.db.patch(token._id, { leadId: survivorId });
  }
  full(sends.length);

  const events = await ctx.db
    .query('campaignEvents')
    .withIndex('by_lead_eventAt', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of events) await ctx.db.patch(row._id, { leadId: survivorId });
  full(events.length);

  // Tracking follows the person; a survivor who objected to profiling gets none of it, the views go back to anonymous.
  const survivor = await ctx.db.get(survivorId);
  const tracked = profilingExcluded(survivor) ? undefined : survivorId;
  const views = await ctx.db
    .query('pageViews')
    .withIndex('by_lead_at', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of views) await ctx.db.patch(row._id, { leadId: tracked });
  full(views.length);

  const visitors = await ctx.db
    .query('webVisitors')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const row of visitors) {
    await ctx.db.patch(row._id, { leadId: tracked, ...(!tracked && { pending: undefined }) });
  }
  full(visitors.length);

  const memberships = await ctx.db
    .query('leadListMembers')
    .withIndex('by_lead', (q) => q.eq('leadId', absorbedId))
    .take(REPOINT_BATCH);
  for (const member of memberships) {
    await deleteListMember(ctx, member);
    const list = await ctx.db.get(member.listId);
    if (list?.kind === 'dynamic') continue;
    const already = await ctx.db
      .query('leadListMembers')
      .withIndex('by_list_lead', (q) => q.eq('listId', member.listId).eq('leadId', survivorId))
      .first();
    if (!already) {
      await insertListMember(ctx, {
        listId: member.listId,
        leadId: survivorId,
        addedBy: member.addedBy,
      });
    }
  }
  full(memberships.length);

  return { moreLeft };
}
