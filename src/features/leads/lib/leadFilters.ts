import type { FilterRule, LeadAdvancedFilter, LeadStandardField } from '@crm/lib/backend';
import { CONSENT_CHANNELS } from '../../../lib/constants';
import type { FieldCatalog, StandardFieldSpec } from '../../filters/lib/advancedFilter';
import type { PropertyDefinitionRow } from '../../properties/types';

/** Only the columns written through the CRM forms: they are also the fields of the « propriété modifiée » trigger, which derived columns never fire. */
export const LEAD_FILTER_FIELDS: StandardFieldSpec<LeadStandardField>[] = [
  { field: 'firstName', label: 'Prénom', type: 'text' },
  { field: 'lastName', label: 'Nom', type: 'text' },
  { field: 'email', label: 'E-mail', type: 'text' },
  { field: 'phone', label: 'Téléphone', type: 'text' },
  { field: 'comment', label: 'Commentaire', type: 'text' },
  { field: 'lifecycleStage', label: 'Statut', type: 'lifecycle' },
  { field: 'ownerIds', label: 'Propriétaires', type: 'assignee' },
  { field: 'isRedFlagged', label: 'Signalé', type: 'boolean' },
  {
    field: 'marketingConsent',
    label: 'Consentement marketing',
    type: 'checkbox',
    options: CONSENT_CHANNELS.map((c) => ({ value: c.value, label: c.label })),
  },
  // Searched as one types: the companies are never all loaded.
  { field: 'companyId', label: 'Entreprise', type: 'company' },
];

const BEHAVIOUR = 'Comportement';

/** Every lead column the advanced filter offers, behavioural signals included. */
function leadFilterFields(): StandardFieldSpec<LeadStandardField>[] {
  return [
    ...LEAD_FILTER_FIELDS,
    { field: 'createdAt', label: 'Date de création', type: 'timestamp' },
    { field: 'leadScore', label: 'Score', type: 'number' },
    { field: 'lastActivityAt', label: 'Dernière activité', type: 'timestamp', group: BEHAVIOUR },
    { field: 'lastEmailOpenAt', label: 'A ouvert un e-mail', type: 'timestamp', group: BEHAVIOUR },
    {
      field: 'emailOpenCount',
      label: "Ouvertures d'e-mail (nombre)",
      type: 'number',
      group: BEHAVIOUR,
    },
    { field: 'lastEmailClickAt', label: 'A cliqué un lien', type: 'timestamp', group: BEHAVIOUR },
    { field: 'emailClickCount', label: 'Clics de lien (nombre)', type: 'number', group: BEHAVIOUR },
    {
      field: 'lastFormSubmissionAt',
      label: 'A soumis un formulaire',
      type: 'timestamp',
      group: BEHAVIOUR,
    },
    {
      field: 'formSubmissionCount',
      label: 'Formulaires soumis (nombre)',
      type: 'number',
      group: BEHAVIOUR,
    },
    { field: 'lastPageViewAt', label: 'A visité une page', type: 'timestamp', group: BEHAVIOUR },
    { field: 'pageViewCount', label: 'Pages vues (nombre)', type: 'number', group: BEHAVIOUR },
    { field: 'visitedPages', label: 'Pages visitées (chemin)', type: 'pages', group: BEHAVIOUR },
    {
      field: 'optedOut',
      label: 'Désinscrit de',
      type: 'checkbox',
      options: CONSENT_CHANNELS.map((c) => ({ value: c.value, label: c.label })),
    },
    // Its value control loads the lists itself, when a rule on them is shown.
    { field: 'listIds', label: 'Listes', type: 'list', group: BEHAVIOUR },
    // The same for the subscription types.
    { field: 'subscribedTo', label: 'Est inscrit à', type: 'subscription' },
  ];
}

export const LEAD_FIELD_LABEL: Record<LeadStandardField, string> = Object.fromEntries(
  leadFilterFields().map((f) => [f.field, f.label]),
) as Record<LeadStandardField, string>;

/** The lead catalog for the builder: built-in columns + the lead definitions. */
export function leadFieldCatalog(
  definitions: PropertyDefinitionRow[],
): FieldCatalog<LeadStandardField> {
  return { standard: leadFilterFields(), definitions };
}

/** The `marketingConsent` value auto-seeded for a given campaign channel. */
const CHANNEL_CONSENT: Record<'email' | 'sms', string> = { email: 'email', sms: 'sms' };

type LeadRule = FilterRule<LeadStandardField>;

/** The seeded rules: the channel's address, and for a marketing campaign the subscription it targets, or the channel's consent when none is chosen. */
export function applyRecipientFilter(
  filter: LeadAdvancedFilter | undefined,
  channel: 'email' | 'sms',
  messageType: 'marketing' | 'transactional',
  subscriptionTypeId?: string,
  mode: 'initial' | 'update' = 'update',
): LeadAdvancedFilter {
  const channelField: LeadStandardField = channel === 'email' ? 'email' : 'phone';
  const isChannelRule = (r: LeadRule) =>
    r.field.kind === 'standard' &&
    (r.field.field === 'email' || r.field.field === 'phone') &&
    r.operator === 'isNotEmpty';
  // Only the single-value email/sms consent rules are auto-managed; a consent rule authored by hand is left alone.
  const isAutoConsentRule = (r: LeadRule) =>
    r.field.kind === 'standard' &&
    r.operator === 'contains' &&
    Array.isArray(r.value) &&
    r.value.length === 1 &&
    ((r.field.field === 'marketingConsent' && (r.value[0] === 'email' || r.value[0] === 'sms')) ||
      r.field.field === 'subscribedTo');

  const channelRule: LeadRule = {
    field: { kind: 'standard', field: channelField },
    operator: 'isNotEmpty',
    value: undefined,
  };
  const consentRule: LeadRule | null =
    messageType !== 'marketing'
      ? null
      : subscriptionTypeId
        ? {
            field: { kind: 'standard', field: 'subscribedTo' },
            operator: 'contains',
            value: [subscriptionTypeId],
          }
        : {
            field: { kind: 'standard', field: 'marketingConsent' },
            operator: 'contains',
            value: [CHANNEL_CONSENT[channel]],
          };
  const seeded = consentRule ? [channelRule, consentRule] : [channelRule];

  // No placeholder rule: without an existing filter, the group holds only the seeded rules.
  const base = filter ?? { combinator: 'and' as const, groups: [] };
  // On entry, the URL may already contain contact or consent criteria from
  // Leads. Later edits replace only the defaults at the start of a branch:
  // of every branch, as a filter switched from « ou » to « et » keeps them in each.
  let groups = base.groups
    .map((group) => {
      if (mode === 'initial') {
        // A reload already has the seeded prefix in the URL.
        const prefix = group.rules.slice(0, seeded.length);
        if (group.combinator !== 'and' || JSON.stringify(prefix) !== JSON.stringify(seeded))
          return group;
        return { ...group, rules: group.rules.slice(seeded.length) };
      }
      // Either default may have been removed by hand: the one left still leads the branch.
      let rules = group.rules;
      if (rules[0] && isChannelRule(rules[0])) rules = rules.slice(1);
      if (rules[0] && isAutoConsentRule(rules[0])) rules = rules.slice(1);
      return { ...group, rules };
    })
    .filter((g) => g.rules.length > 0);
  if (groups.length === 0) groups = [{ combinator: 'and', rules: [] }];
  // A recipient rule must never be an alternative to the user's criteria.
  // For (A or B) and consent, distribute consent to each branch of the disjunction.
  if (base.combinator === 'or') {
    const branches = groups.flatMap((g) =>
      g.combinator === 'and' ? [g.rules] : g.rules.map((rule) => [rule]),
    );
    return {
      combinator: 'or',
      groups: branches.map((rules) => ({ combinator: 'and', rules: [...seeded, ...rules] })),
    };
  }
  if (groups[0].combinator === 'and') {
    groups[0] = { combinator: 'and', rules: [...seeded, ...groups[0].rules] };
  } else {
    groups.unshift({ combinator: 'and', rules: seeded });
  }
  return { combinator: 'and', groups };
}
