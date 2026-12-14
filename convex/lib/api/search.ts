import { type Infer, v } from 'convex/values';
import {
  type AdvancedFilter,
  type CompanyStandardField,
  type DealStandardField,
  type FilterRule,
  isActiveRule,
  type LeadStandardField,
} from '../../_lib/validators/filters';
import { apiError } from './errors';
import { parseBody } from './bodies';
import { paginationOptsOf } from './http';

// HubSpot's CRM search (POST /crm/v3/objects/{type}/search), translated into the advanced-filter engine of the lists and segments.

const OPERATORS = [
  'EQ',
  'NEQ',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'BETWEEN',
  'IN',
  'NOT_IN',
  'HAS_PROPERTY',
  'NOT_HAS_PROPERTY',
  'CONTAINS_TOKEN',
] as const;
type Operator = (typeof OPERATORS)[number];

const searchFilter = v.object({
  propertyName: v.string(),
  operator: v.union(...OPERATORS.map((op) => v.literal(op))),
  value: v.optional(v.union(v.string(), v.number(), v.boolean())),
  highValue: v.optional(v.union(v.string(), v.number())),
  values: v.optional(v.array(v.union(v.string(), v.number(), v.boolean()))),
});
type SearchFilter = Infer<typeof searchFilter>;

const searchBody = v.object({
  query: v.optional(v.string()),
  filterGroups: v.optional(v.array(v.object({ filters: v.array(searchFilter) }))),
  limit: v.optional(v.number()),
  after: v.optional(v.union(v.string(), v.null())),
});

const MAX_GROUPS = 5;
const MAX_FILTERS_PER_GROUP = 6;
const MAX_FILTERS = 18;

/** The standard fields a search may name: the engine's, less those that need loads beyond the record (lists, subscriptions) or are internal (visited pages). */
export const SEARCH_FIELDS = {
  contacts: [
    'firstName',
    'lastName',
    'email',
    'phone',
    'comment',
    'lifecycleStage',
    'ownerIds',
    'isRedFlagged',
    'marketingConsent',
    'companyId',
    'createdAt',
    'leadScore',
    'lastActivityAt',
    'lastEmailOpenAt',
    'emailOpenCount',
    'lastEmailClickAt',
    'emailClickCount',
    'lastFormSubmissionAt',
    'formSubmissionCount',
    'lastPageViewAt',
    'pageViewCount',
  ] satisfies LeadStandardField[],
  companies: [
    'name',
    'domain',
    'country',
    'website',
    'sector',
    'headcount',
    'createdAt',
  ] satisfies CompanyStandardField[],
  deals: [
    'title',
    'amount',
    'currency',
    'status',
    'stageKey',
    'stageTags',
    'ownerIds',
    'expectedCloseDate',
    'createdAt',
  ] satisfies DealStandardField[],
} as const;
export type SearchEntity = keyof typeof SEARCH_FIELDS;

/** Stored normalized (lowercased): an exact value is lowered the same way, as `?email=` and `?domain=` are. */
const LOWERCASED_FIELDS = new Set(['email', 'domain']);

export interface ParsedSearch<F extends string> {
  query?: string;
  filter?: AdvancedFilter<F>;
  /** Custom property definition ids the filter names, to be checked against the entity's live definitions. */
  customIds: string[];
  paginationOpts: { numItems: number; cursor: string | null };
}

const invalid = (message: string, details?: Record<string, string | number>) =>
  apiError(400, 'invalid_search', message, details);

/** `GTE ""` would become an open-ended range the engine keeps, matching every record with a value: an empty value is no value. */
function scalar(f: SearchFilter): string | number | boolean {
  if (f.value === undefined || f.value === '')
    throw invalid(`${f.operator} needs a value.`, field(f));
  return f.value;
}

function orderable(value: unknown, f: SearchFilter): string | number {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw invalid(`${f.operator} needs a number or a date.`, field(f));
  }
  return value;
}

function stringValues(f: SearchFilter): string[] {
  if (!f.values?.length) throw invalid(`${f.operator} needs a non-empty values array.`, field(f));
  // The engine compares option lists as strings: a number here would never match.
  if (!f.values.every((x): x is string => typeof x === 'string')) {
    throw invalid(`${f.operator} values must be strings.`, field(f));
  }
  return f.values;
}

const field = (f: SearchFilter) => ({ propertyName: f.propertyName });

function ruleOf(f: SearchFilter): Omit<FilterRule, 'field'> {
  const op: Operator = f.operator;
  switch (op) {
    case 'EQ':
      return { operator: 'equals', value: scalar(f) };
    case 'NEQ':
      return { operator: 'notEquals', value: scalar(f) };
    case 'GT':
      return { operator: 'gt', value: orderable(scalar(f), f) };
    case 'LT':
      return { operator: 'lt', value: orderable(scalar(f), f) };
    case 'GTE':
      return { operator: 'between', value: { min: orderable(scalar(f), f) } };
    case 'LTE':
      return { operator: 'between', value: { max: orderable(scalar(f), f) } };
    case 'BETWEEN':
      if (f.highValue === undefined || f.highValue === '')
        throw invalid('BETWEEN needs a highValue.', field(f));
      return {
        operator: 'between',
        value: { min: orderable(scalar(f), f), max: orderable(f.highValue, f) },
      };
    case 'IN':
      return { operator: 'equals', value: stringValues(f) };
    case 'NOT_IN':
      return { operator: 'notEquals', value: stringValues(f) };
    case 'HAS_PROPERTY':
      return { operator: 'isNotEmpty' };
    case 'NOT_HAS_PROPERTY':
      return { operator: 'isEmpty' };
    case 'CONTAINS_TOKEN':
      if (typeof f.value !== 'string')
        throw invalid('CONTAINS_TOKEN needs a text value.', field(f));
      return { operator: 'contains', value: f.value };
  }
}

const lowered = (value: FilterRule['value']): FilterRule['value'] =>
  typeof value === 'string'
    ? value.trim().toLowerCase()
    : Array.isArray(value)
      ? value.map((x) => x.trim().toLowerCase())
      : value;

/** A search body → the engine's filter (groups OR'ed, filters AND'ed); 400 on anything it cannot honour. */
export function parseSearch<E extends SearchEntity>(
  entity: E,
  body: unknown,
): ParsedSearch<(typeof SEARCH_FIELDS)[E][number]> {
  type F = (typeof SEARCH_FIELDS)[E][number];
  const parsed = parseBody(searchBody, body);
  const groups = parsed.filterGroups ?? [];
  if (groups.length > MAX_GROUPS) throw invalid(`At most ${MAX_GROUPS} filterGroups.`);
  if (groups.some((g) => g.filters.length > MAX_FILTERS_PER_GROUP)) {
    throw invalid(`At most ${MAX_FILTERS_PER_GROUP} filters per group.`);
  }
  if (groups.reduce((n, g) => n + g.filters.length, 0) > MAX_FILTERS) {
    throw invalid(`At most ${MAX_FILTERS} filters in all.`);
  }

  const standard = SEARCH_FIELDS[entity] as readonly string[];
  const customIds = new Set<string>();
  const filterGroups = groups.map((g) => ({
    combinator: 'and' as const,
    rules: g.filters.map((f): FilterRule<F> => {
      const rule = ruleOf(f);
      if (standard.includes(f.propertyName)) {
        const value = LOWERCASED_FIELDS.has(f.propertyName) ? lowered(rule.value) : rule.value;
        const out = { ...rule, value, field: { kind: 'standard', field: f.propertyName as F } };
        if (value === undefined) delete out.value;
        return out as FilterRule<F>;
      }
      customIds.add(f.propertyName);
      return { ...rule, field: { kind: 'custom', definitionId: f.propertyName } } as FilterRule<F>;
    }),
  }));
  // A rule the engine deems inactive (an empty value) would be skipped, and the search would match everything.
  for (const g of filterGroups) {
    for (const rule of g.rules) {
      if (!isActiveRule(rule)) {
        throw invalid('A filter value cannot be empty.', {
          propertyName: rule.field.kind === 'standard' ? rule.field.field : rule.field.definitionId,
        });
      }
    }
  }
  if (groups.some((g) => g.filters.length === 0)) throw invalid('A filter group cannot be empty.');

  // The list routes read ?limit=; the same bounds apply to the body's.
  const url = new URL('http://search');
  if (parsed.limit !== undefined) url.searchParams.set('limit', String(parsed.limit));
  if (parsed.after) url.searchParams.set('cursor', parsed.after);
  const paginationOpts = paginationOptsOf(url);

  const query = parsed.query?.trim();
  return {
    query: query ? query : undefined,
    filter: filterGroups.length ? { combinator: 'or', groups: filterGroups } : undefined,
    customIds: [...customIds],
    paginationOpts,
  };
}
