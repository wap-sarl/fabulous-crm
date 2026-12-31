import { refusal, refusalText } from '../../_lib/refusal';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import type { LeadImportRow } from '../../_lib/validators/imports';
import { type LifecycleConfig, lifecycleStageIndex } from '../../_lib/validators/lifecycle';
import type { PropertyValue } from '../../_lib/validators/properties';
import type { ImportMatchReason } from '../../_lib/validators/duplicates';
import { dispatchWorkflowTrigger, loadActiveWorkflows } from '../workflows/dispatch';
import { diffLeadFilterFields } from '../workflows/rules';
import { computeChanges, logAudit, updateAuditFields } from '../audit/log';
import { filterUndefined, isNotDeleted } from '../shared/db';
import { requireValidAddress } from '../addresses/validation';
import { resolveCompanyForLead } from '../companies/lookup';
import { findNamesake } from '../duplicates/detection';
import { insertListMember } from '../leadLists/members';
import { insertLifecycleHistory, loadLifecycleConfig, planLifecycleTransition } from './lifecycle';
import { createLeadRecord } from './records';
import { cleanOwnerIds } from '../users/owners';
import { heldValues } from '../properties/unique';
import {
  loadPropertyDefsById,
  type PropertyDefinitionDoc,
  sanitizeCustomProperties,
} from '../properties/definitions';

// The import plans a row, then applies the plan: a dry run and the run it precedes read the same rules by construction.

/** Emails are stored lowercased so the upsert can match on them. */
export function normalizeEmail(raw: string | undefined): string | undefined {
  const email = raw?.trim().toLowerCase();
  return email || undefined;
}

/** What is loaded once per batch rather than per row. */
export interface LeadImportCaches {
  propertyDefsById: Map<string, PropertyDefinitionDoc>;
  activeWorkflows: Doc<'workflows'>[];
  lifecycle: LifecycleConfig;
  // Company lookups and creations memoized across the batch: many rows share a domain.
  companyCache: Map<string, Id<'companies'>>;
}

export async function loadLeadImportCaches(ctx: MutationCtx): Promise<LeadImportCaches> {
  return {
    propertyDefsById: await loadPropertyDefsById(ctx, 'lead'),
    activeWorkflows: await loadActiveWorkflows(ctx),
    lifecycle: await loadLifecycleConfig(ctx),
    companyCache: new Map(),
  };
}

export type LeadImportPlan =
  | { kind: 'error'; error: string }
  | { kind: 'create'; customProperties: Record<string, PropertyValue> | undefined }
  | {
      kind: 'update';
      lead: Doc<'leads'>;
      customProperties: Record<string, PropertyValue> | undefined;
    }
  /** No email nor identifier match, but a contact of the same name in the same place: the caller decides between update and create. */
  | { kind: 'duplicate'; lead: Doc<'leads'>; reasons: ImportMatchReason[] };

/** The contact a row updates: the live one on that email, else a deleted one to revive, as the API does. */
export async function findLeadByEmail(
  ctx: MutationCtx,
  email: string,
): Promise<Doc<'leads'> | null> {
  const rows = await ctx.db
    .query('leads')
    .withIndex('by_email', (q) => q.eq('email', email))
    .collect();
  return rows.find(isNotDeleted) ?? rows[0] ?? null;
}

export function leadLabel(lead: Pick<Doc<'leads'>, 'firstName' | 'lastName' | 'email'>): string {
  const name = `${lead.firstName} ${lead.lastName}`.trim();
  return lead.email ? `${name} (${lead.email})` : name;
}

/** The contact a row updates: the one matched already or by email, else the one that holds its identifiers. When they are not one and the same, the row is refused rather than guessed. */
async function leadOfRow(
  ctx: MutationCtx,
  matched: Doc<'leads'> | null,
  customProperties: Record<string, PropertyValue> | undefined,
): Promise<Doc<'leads'> | null> {
  const held = await heldValues(ctx, customProperties);
  const live = matched && isNotDeleted(matched) ? matched : null;
  const id = live?._id ?? held[0]?.leadId;
  const other = held.find(({ leadId }) => leadId !== id);
  if (other) throw refusal('identifier_conflict', { reason: other.def.label });
  if (live) return live;
  if (id) {
    const holder = await ctx.db.get(id);
    // A contact the caller may not see.
    if (!holder) throw refusal('unique_value_taken', { reason: held[0].def.label });
    return holder;
  }
  // A deleted contact comes back with the identifiers it had: someone may have them by now.
  const theirs = matched ? await heldValues(ctx, matched.customProperties) : [];
  const taken = theirs.find(({ def }) => !(def._id in (customProperties ?? {})));
  if (taken) {
    throw refusal('unique_value_taken', { reason: taken.def.label });
  }
  return matched;
}

/** What the row would do, without writing: `matchId` is the duplicate a dry run found and the policy chose to update. */
export async function planLeadImport(
  ctx: MutationCtx,
  row: LeadImportRow,
  caches: LeadImportCaches,
  opts: { matchId?: Id<'leads'>; detectDuplicates: boolean },
): Promise<LeadImportPlan> {
  let customProperties: Record<string, PropertyValue> | undefined;
  try {
    requireValidAddress(row.address);
    customProperties = sanitizeCustomProperties(caches.propertyDefsById, row.customProperties);
    if (
      row.lifecycleStage !== undefined &&
      lifecycleStageIndex(caches.lifecycle, row.lifecycleStage) === -1
    ) {
      throw refusal('unknown_lifecycle_stage');
    }
  } catch (e) {
    return { kind: 'error', error: refusalText(e, 'invalid_property_value') };
  }
  const email = normalizeEmail(row.email);
  const matched = opts.matchId ? await ctx.db.get(opts.matchId) : null;
  let existing: Doc<'leads'> | null;
  try {
    existing = await leadOfRow(
      ctx,
      matched ?? (email ? await findLeadByEmail(ctx, email) : null),
      customProperties,
    );
  } catch (e) {
    return { kind: 'error', error: refusalText(e, 'identifier_conflict') };
  }
  if (existing) return { kind: 'update', lead: existing, customProperties };
  if (opts.detectDuplicates) {
    const duplicate = await findNamesake(ctx, {
      ...row,
      customProperties,
      place: row.address ?? row.place,
    });
    if (duplicate) return { kind: 'duplicate', ...duplicate };
  }
  return { kind: 'create', customProperties };
}

export interface LeadImportActor {
  userId: Id<'users'>;
  // The static list every created or updated contact joins.
  listId?: Id<'leadLists'>;
  // An update only fills what the contact lacks.
  keepExisting?: boolean;
}

export type LeadImportResult =
  | { kind: 'created'; leadId: Id<'leads'> }
  | { kind: 'updated'; leadId: Id<'leads'> }
  | { kind: 'error'; error: string };

/** Idempotent: the same lead may appear in several batches of an import. */
async function addLeadToList(
  ctx: MutationCtx,
  listId: Id<'leadLists'>,
  leadId: Id<'leads'>,
  userId: Id<'users'>,
  workflows?: Doc<'workflows'>[],
): Promise<void> {
  const existing = await ctx.db
    .query('leadListMembers')
    .withIndex('by_list_lead', (q) => q.eq('listId', listId).eq('leadId', leadId))
    .first();
  if (existing) return;
  await insertListMember(ctx, { listId, leadId, addedBy: userId });
  await dispatchWorkflowTrigger(
    ctx,
    leadId,
    { type: 'list_membership_changed', change: 'added', listId },
    { workflows },
  );
}

const isEmpty = (value: unknown) =>
  value === undefined || value === '' || (Array.isArray(value) && value.length === 0);

/** The row without what the contact already has, so its update only fills the gaps. */
function onlyMissing(row: LeadImportRow, lead: Doc<'leads'>): LeadImportRow {
  const missing = <V>(current: unknown, value: V) => (isEmpty(current) ? value : undefined);
  return {
    firstName: lead.firstName || row.firstName,
    lastName: lead.lastName || row.lastName,
    email: row.email,
    phone: missing(lead.phone, row.phone),
    address: missing(lead.address, row.address),
    comment: missing(lead.comment, row.comment),
    ownerIds: missing(lead.ownerIds, row.ownerIds),
    isRedFlagged: missing(lead.isRedFlagged, row.isRedFlagged),
    lifecycleStage: missing(lead.lifecycleStage, row.lifecycleStage),
    company: missing(lead.companyId, row.company),
    customProperties:
      row.customProperties &&
      Object.fromEntries(
        Object.entries(row.customProperties).filter(([id]) => isEmpty(lead.customProperties?.[id])),
      ),
  };
}

/** Writes what `planLeadImport` decided; a `duplicate` plan is applied as an update of that contact. */
export async function applyLeadImport(
  ctx: MutationCtx,
  source: LeadImportRow,
  plan: Exclude<LeadImportPlan, { kind: 'error' }>,
  caches: LeadImportCaches,
  actor: LeadImportActor,
): Promise<LeadImportResult> {
  const { userId, listId, keepExisting } = actor;
  const row = keepExisting && plan.kind !== 'create' ? onlyMissing(source, plan.lead) : source;
  const email = normalizeEmail(row.email);
  if (plan.kind === 'update' || plan.kind === 'duplicate') {
    const existing = plan.lead;
    const customProperties =
      plan.kind === 'update' && !keepExisting
        ? plan.customProperties
        : sanitizeCustomProperties(caches.propertyDefsById, row.customProperties);
    // Upsert: only patch columns the file provided (filterUndefined drops the rest, keeping existing values).
    const updates: Record<string, unknown> = filterUndefined({
      firstName: row.firstName.trim(),
      lastName: row.lastName.trim(),
      // A duplicate matched on something else than the email may bring one.
      email: existing.email === undefined ? email : undefined,
      phone: row.phone?.trim() || undefined,
      address: row.address,
      comment: row.comment,
      ownerIds: row.ownerIds ? await cleanOwnerIds(ctx, row.ownerIds) : undefined,
      isRedFlagged: row.isRedFlagged,
    });
    // Merge custom properties: provided keys overwrite, the rest are kept.
    if (customProperties && Object.keys(customProperties).length) {
      updates.customProperties = { ...existing.customProperties, ...customProperties };
    }
    // Company: explicit data (re)attaches; otherwise a company-less contact gets the automatic email-domain match.
    try {
      if (row.company || !existing.companyId) {
        const matched = await resolveCompanyForLead(
          ctx,
          row.company ?? {},
          existing.email ?? email,
          { userId },
          caches.companyCache,
        );
        if (matched) updates.companyId = matched;
      }
    } catch (e) {
      return { kind: 'error', error: refusalText(e, 'company_error') };
    }

    let lifecycleChange: { from: string | undefined; to: string } | undefined;
    if (row.lifecycleStage !== undefined) {
      const transition = planLifecycleTransition(caches.lifecycle, existing, row.lifecycleStage);
      if (transition.kind === 'change') {
        lifecycleChange = transition;
        updates.lifecycleStage = transition.to;
      }
    }

    const changes = computeChanges(existing, updates);
    const patchData: Record<string, unknown> = { ...updates, ...updateAuditFields(userId) };
    // Revive a soft-deleted lead (patching undefined removes the field).
    const revived = existing.deletedAt != null;
    if (revived) patchData.deletedAt = undefined;
    await ctx.db.patch(existing._id, patchData);
    // A revival is a change even when no field differs, as in the API upsert.
    if (changes || revived) {
      await logAudit({
        ctx,
        userId,
        entityType: 'lead',
        entityId: existing._id,
        action: 'update',
        metadata: { changes, ...(revived ? { revived: true } : {}) },
      });
    }
    if (lifecycleChange) {
      await insertLifecycleHistory(ctx, existing._id, lifecycleChange, {
        source: 'import',
        changedBy: userId,
      });
    }
    if (changes) {
      const changedFields = diffLeadFilterFields(existing, updates);
      if (changedFields.length > 0) {
        await dispatchWorkflowTrigger(
          ctx,
          existing._id,
          { type: 'lead_property_changed', changedFields },
          { workflows: caches.activeWorkflows },
        );
      }
    }
    if (listId) await addLeadToList(ctx, listId, existing._id, userId, caches.activeWorkflows);
    return { kind: 'updated', leadId: existing._id };
  }

  let companyId: Id<'companies'> | undefined;
  try {
    companyId =
      (await resolveCompanyForLead(
        ctx,
        row.company ?? {},
        email,
        { userId },
        caches.companyCache,
      )) ?? undefined;
  } catch (e) {
    return { kind: 'error', error: refusalText(e, 'invalid_row') };
  }
  const lifecycleStage = row.lifecycleStage ?? caches.lifecycle.defaultStage;
  const leadId = await createLeadRecord(
    ctx,
    { source: 'import', userId },
    {
      firstName: row.firstName.trim(),
      lastName: row.lastName.trim(),
      email,
      phone: row.phone?.trim() || undefined,
      address: row.address,
      comment: row.comment,
      ownerIds: row.ownerIds?.length ? await cleanOwnerIds(ctx, row.ownerIds) : [userId],
      companyId,
      isRedFlagged: row.isRedFlagged,
      lifecycleStage,
      customProperties: plan.customProperties,
    },
    { workflows: caches.activeWorkflows },
  );
  if (listId) await addLeadToList(ctx, listId, leadId, userId, caches.activeWorkflows);
  return { kind: 'created', leadId };
}
