import { refusal } from '../../_lib/refusal';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import type { PropertyValue } from '../../_lib/validators/properties';
import { PROPERTY_TYPES } from '../../_lib/validators/propertyTypes';
import type { LeadChange } from '../leads/change';
import { isNotDeleted } from '../shared/db';
import type { PropertyDefinitionDoc } from './definitions';

// A property marked as a unique identifier (`definition.unique`) keeps each value of its live contacts in `leadUniqueValues`, one row per contact. The leads trigger maintains the rows in the write's own transaction, whoever writes; a value two contacts share marks their rows `clash`, which only happens before the property is active.

type Values = Doc<'leads'>['customProperties'];

/** The form under which a value is compared with the others of its property; undefined for an empty one, or a property that is no identifier. */
function uniqueKeyOf(def: PropertyDefinitionDoc, value: PropertyValue | undefined) {
  if (!def.unique || !isNotDeleted(def) || value === undefined) return undefined;
  return PROPERTY_TYPES[def.type].uniqueKey?.(value);
}

const rowsHolding = (
  ctx: QueryCtx | MutationCtx,
  definitionId: Id<'propertyDefinitions'>,
  value: string,
) =>
  ctx.db
    .query('leadUniqueValues')
    .withIndex('by_value', (q) => q.eq('definitionId', definitionId).eq('value', value))
    .take(2);

const uniqueValueTaken = (def: PropertyDefinitionDoc, leadId: Id<'leads'>) =>
  refusal('unique_value_taken', {
    reason: def.label,
    message: `« ${def.label} » : cette valeur est déjà celle d’un autre contact.`,
    propertyId: def._id,
    existingId: leadId,
  });

export interface HeldValue {
  def: PropertyDefinitionDoc;
  leadId: Id<'leads'>;
}

/** The active identifiers among these values that another contact than `selfId` holds. */
export async function heldValues(
  ctx: QueryCtx | MutationCtx,
  values: Values,
  selfId?: Id<'leads'>,
): Promise<HeldValue[]> {
  const held: HeldValue[] = [];
  for (const { def, key } of await activeKeys(ctx, values)) {
    const [row] = await rowsHolding(ctx, def._id, key);
    if (row && row.leadId !== selfId) held.push({ def, leadId: row.leadId });
  }
  return held;
}

/** The values that identify a contact, under the form they are compared in. */
export async function activeKeys(
  ctx: QueryCtx | MutationCtx,
  values: Values,
): Promise<{ def: PropertyDefinitionDoc; key: string }[]> {
  const keys: { def: PropertyDefinitionDoc; key: string }[] = [];
  for (const [id, value] of Object.entries(values ?? {})) {
    const definitionId = ctx.db.normalizeId('propertyDefinitions', id);
    const def = definitionId && (await ctx.db.get(definitionId));
    if (def?.unique?.status !== 'active') continue;
    const key = uniqueKeyOf(def, value);
    if (key !== undefined) keys.push({ def, key });
  }
  return keys;
}

/** A property whose last shared value is gone starts to be enforced. */
async function activateIfClear(
  ctx: MutationCtx,
  definitionId: Id<'propertyDefinitions'>,
): Promise<void> {
  const def = await ctx.db.get(definitionId);
  if (def?.unique?.status !== 'blocked' || (await hasClash(ctx, definitionId))) return;
  await ctx.db.patch(definitionId, { unique: { ...def.unique, status: 'active' } });
}

export async function hasClash(
  ctx: MutationCtx,
  definitionId: Id<'propertyDefinitions'>,
): Promise<boolean> {
  const row = await ctx.db
    .query('leadUniqueValues')
    .withIndex('by_clash', (q) => q.eq('definitionId', definitionId).eq('clash', true))
    .first();
  return row !== null;
}

/** Brings the row of one contact and one property to the contact's current value; refuses one already held once the property is active. */
export async function syncUniqueValue(
  ctx: MutationCtx,
  leadId: Id<'leads'>,
  def: PropertyDefinitionDoc,
  value: PropertyValue | undefined,
): Promise<void> {
  if (!def.unique) return;
  const key = uniqueKeyOf(def, value);
  const row = await ctx.db
    .query('leadUniqueValues')
    .withIndex('by_lead', (q) => q.eq('leadId', leadId).eq('definitionId', def._id))
    .unique();
  if (row?.value === key) return;

  if (row) {
    await ctx.db.delete(row._id);
    if (row.clash) {
      const rest = await rowsHolding(ctx, def._id, row.value);
      if (rest.length === 1) await ctx.db.patch(rest[0]._id, { clash: false });
    }
  }
  if (key !== undefined) {
    const others = await rowsHolding(ctx, def._id, key);
    if (others.length > 0 && def.unique.status === 'active') {
      throw uniqueValueTaken(def, others[0].leadId);
    }
    for (const other of others) {
      if (!other.clash) await ctx.db.patch(other._id, { clash: true });
    }
    await ctx.db.insert('leadUniqueValues', {
      definitionId: def._id,
      value: key,
      leadId,
      clash: others.length > 0,
    });
  }
  if (row?.clash) await activateIfClear(ctx, def._id);
}

/** A deleted contact holds nothing: its values are free for another. */
const heldBy = (lead: Doc<'leads'> | null) =>
  lead && isNotDeleted(lead) ? (lead.customProperties ?? {}) : {};

/** Trigger on `leads`: only the properties a write changes are looked at. */
export async function syncLeadUniqueValues(ctx: MutationCtx, change: LeadChange): Promise<void> {
  const before = heldBy(change.oldDoc);
  const after = heldBy(change.newDoc);
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[id]) === JSON.stringify(after[id])) continue;
    const definitionId = ctx.db.normalizeId('propertyDefinitions', id);
    const def = definitionId && (await ctx.db.get(definitionId));
    if (def) await syncUniqueValue(ctx, change.id, def, after[id]);
  }
}
