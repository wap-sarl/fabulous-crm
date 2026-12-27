import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import type { MarketingConsentChannel } from '../../_lib/validators/crm';
import { phoneKey } from '../duplicates/detection';
import { keyedHash } from '../forms/submission';
import { insertSystemNote } from '../leads/notes';
import { applyConsentChoice } from './choice';

/** Records read per address: a switchboard number is shared by many. */
const SAME_ADDRESS_LIMIT = 100;
/** What a refusal known by a phone number says of another contact on that number; an e-mail address is the person's own and carries every channel. */
const PHONE_CHANNELS: MarketingConsentChannel[] = ['sms', 'telephone_canvassing'];

type Address = { email?: string; phone?: string };

/** The records on that e-mail and on that number, deleted ones included. */
async function recordsAt(ctx: MutationCtx, { email, phone }: Address) {
  const number = phoneKey(phone);
  const [byEmail, byPhone] = await Promise.all([
    email
      ? ctx.db
          .query('leads')
          .withIndex('by_email', (q) => q.eq('email', email))
          .take(SAME_ADDRESS_LIMIT)
      : [],
    number
      ? ctx.db
          .query('leads')
          .withIndex('by_dedupe_phone', (q) => q.eq('dedupe.phone', number))
          .take(SAME_ADDRESS_LIMIT)
      : [],
  ]);
  return { byEmail, byPhone };
}

const optOutOf = (ctx: MutationCtx, key: string) =>
  ctx.db
    .query('optOutKeys')
    .withIndex('by_key', (q) => q.eq('key', key))
    .unique();

/** The address as kept once its contact is gone: a keyed hash, which recognises the address and does not give it back. */
async function keysOf({ email, phone }: Address): Promise<{ email?: string; phone?: string }> {
  const number = phoneKey(phone);
  return {
    email: email ? await keyedHash('opt-out', `email:${email}`) : undefined,
    phone: number ? await keyedHash('opt-out', `phone:${number}`) : undefined,
  };
}

/** The channels already refused at an address, by any record that holds it, in the trash or purged since. */
export async function knownRefusals(
  ctx: MutationCtx,
  address: Address,
): Promise<MarketingConsentChannel[]> {
  const { byEmail, byPhone } = await recordsAt(ctx, address);
  const refused = new Set(byEmail.flatMap((lead) => lead.optedOut ?? []));
  const add = (channels: MarketingConsentChannel[] = []) => {
    for (const channel of channels) if (PHONE_CHANNELS.includes(channel)) refused.add(channel);
  };
  for (const lead of byPhone) add(lead.optedOut);
  // No purged refusal yet: nothing to hash for.
  if (await ctx.db.query('optOutKeys').first()) {
    const keys = await keysOf(address);
    if (keys.email) {
      for (const channel of (await optOutOf(ctx, keys.email))?.channels ?? []) refused.add(channel);
    }
    if (keys.phone) add((await optOutOf(ctx, keys.phone))?.channels);
  }
  return [...refused];
}

/** Called before a contact's row is deleted for good: what they refused outlives them, by hash, so that creating them again does not presume their consent. */
export async function keepRefusals(ctx: MutationCtx, lead: Doc<'leads'>): Promise<void> {
  const refused = lead.optedOut ?? [];
  if (refused.length === 0) return;
  const keys = await keysOf(lead);
  const keep = async (key: string | undefined, channels: MarketingConsentChannel[]) => {
    if (!key || channels.length === 0) return;
    const known = await optOutOf(ctx, key);
    if (known) {
      await ctx.db.patch(known._id, { channels: [...new Set([...known.channels, ...channels])] });
    } else await ctx.db.insert('optOutKeys', { key, channels });
  };
  await keep(keys.email, refused);
  await keep(
    keys.phone,
    refused.filter((channel) => PHONE_CHANNELS.includes(channel)),
  );
}

/** An unsubscribe the provider reports is of an address, not of a record: every contact on it is out of e-mail, deleted ones included as they may be restored, and `leadId` whatever address it holds today. */
export async function refuseEmail(
  ctx: MutationCtx,
  refusal: { email: string | undefined; leadId: Id<'leads'> | undefined; note: string },
): Promise<void> {
  const { byEmail } = await recordsAt(ctx, { email: refusal.email?.trim().toLowerCase() });
  const ids = new Set(byEmail.map((lead) => lead._id));
  if (refusal.leadId) ids.add(refusal.leadId);
  for (const id of ids) {
    const lead = await ctx.db.get(id);
    if (!lead) continue;
    if (lead.optedOut?.includes('email') && !lead.marketingConsent.includes('email')) continue;
    await applyConsentChoice(ctx, lead, { refused: ['email'] }, { source: 'email_unsubscribe' });
    await insertSystemNote(ctx, id, refusal.note, Date.now());
  }
}
