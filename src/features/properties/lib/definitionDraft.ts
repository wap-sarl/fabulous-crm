import { slugOf } from '@crm/lib/backend';
import type { PropertyType, PropertyValidation } from '@crm/lib/backend';
import { rulesOf } from './customProperties';

// What the property dialog holds while it is filled in, and what it sends.

interface DraftOption {
  uid: string;
  value: string; // stable slug; '' for a not-yet-persisted new option
  label: string;
  locked?: boolean; // true for already-saved options: value must not change
}

export const newUid = () => crypto.randomUUID();

/** Validation rules held as strings for controlled inputs; parsed on submit. */
export interface DraftValidation {
  min: string;
  max: string;
  minLength: string;
  maxLength: string;
  pattern: string;
}

export interface Draft {
  label: string;
  type: PropertyType;
  showInTable: boolean;
  unique: boolean;
  options: DraftOption[];
  validation: DraftValidation;
}

const EMPTY_VALIDATION: DraftValidation = {
  min: '',
  max: '',
  minLength: '',
  maxLength: '',
  pattern: '',
};

export const EMPTY_DRAFT: Draft = {
  label: '',
  type: 'text',
  showInTable: false,
  unique: false,
  options: [],
  validation: EMPTY_VALIDATION,
};

/** Parse a numeric input; '' → undefined. */
function num(s: string): number | undefined {
  const t = s.trim();
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** Build the validation payload for the given type (registry rules), or undefined when none. */
export function buildValidation(
  type: PropertyType,
  dv: DraftValidation,
): PropertyValidation | undefined {
  const obj: Record<string, number | string | undefined> = {};
  for (const key of rulesOf(type)) {
    obj[key] = key === 'pattern' ? dv.pattern.trim() || undefined : num(dv[key]);
  }
  const cleaned = Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as PropertyValidation;
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

/** Assign stable, unique slug values to options that don't have one yet. */
export function finalizeOptions(options: DraftOption[]): DraftOption[] {
  const used = new Set<string>();
  const result: DraftOption[] = [];
  for (const opt of options) {
    const label = opt.label.trim();
    if (!label) continue;
    let value = opt.value.trim() || slugOf(label) || 'option';
    if (used.has(value)) {
      let n = 2;
      while (used.has(`${value}-${n}`)) n += 1;
      value = `${value}-${n}`;
    }
    used.add(value);
    result.push({ uid: opt.uid, value, label });
  }
  return result;
}
