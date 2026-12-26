import { z } from 'zod';
import { EMAIL_ERROR_MESSAGES } from '@crm/lib/types';
import type { Id, PropertyValue } from '@crm/lib/backend';
import { DEFAULT_COUNTRY, validateAddress } from '@crm/lib/backend';
import type { AddressValue } from '@crm/design-system';
import type { LeadRow } from '../types';

export interface FormState {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  /** '' = the configured default stage (create only). */
  lifecycleStage: string;
  /** '' = none. The server never fills it in: a domain match is proposed, not applied. */
  companyId: Id<'companies'> | '';
  ownerIds: string[];
  isRedFlagged: boolean;
  comment: string;
  address: AddressValue;
  customProperties: Record<string, PropertyValue>;
}

export const EMPTY_ADDRESS: AddressValue = {
  country: DEFAULT_COUNTRY,
  streetNumber: '',
  street: '',
  postalCode: '',
  city: '',
};

/** The address as it is stored: trimmed, or undefined when nothing but the country is filled in. */
export function addressPayload(a: AddressValue) {
  if (!(a.street || a.postalCode || a.city || a.region)) return undefined;
  return {
    country: a.country,
    streetNumber: a.streetNumber.trim(),
    street: a.street.trim(),
    line2: a.line2?.trim() || undefined,
    postalCode: a.postalCode.trim(),
    city: a.city.trim(),
    region: a.region || undefined,
  };
}

/** What is wrong with an address about to be stored; an empty one is fine. */
export function addressError(a: AddressValue): string | null {
  const address = addressPayload(a);
  return address ? validateAddress(address) : null;
}

/** What is wrong with one required field, in the words of the whole form. */
export function identityError(field: RequiredField, value: string): string | null {
  const result = identitySchema.shape[field].safeParse(value);
  return result.success ? null : (result.error.issues[0]?.message ?? null);
}

export function emptyForm(): FormState {
  return {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    lifecycleStage: '',
    companyId: '',
    ownerIds: [],
    isRedFlagged: false,
    comment: '',
    address: EMPTY_ADDRESS,
    customProperties: {},
  };
}

/** A stored address as the address fields edit it. */
export function addressValue(address: LeadRow['address']): AddressValue {
  return {
    country: address?.country ?? DEFAULT_COUNTRY,
    streetNumber: address?.streetNumber ?? '',
    street: address?.street ?? '',
    line2: address?.line2,
    postalCode: address?.postalCode ?? '',
    city: address?.city ?? '',
    region: address?.region,
  };
}

export function fromLead(lead: LeadRow): FormState {
  return {
    firstName: lead.firstName,
    lastName: lead.lastName,
    email: lead.email ?? '',
    phone: lead.phone ?? '',
    lifecycleStage: lead.lifecycleStage ?? '',
    companyId: lead.companyId ?? '',
    ownerIds: lead.ownerIds,
    isRedFlagged: lead.isRedFlagged,
    comment: lead.comment ?? '',
    address: addressValue(lead.address),
    customProperties: { ...(lead.customProperties ?? {}) },
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What an edit changed, as `updateLead` takes it: a field left as it was is omitted, to keep what a colleague saved in it since the form opened; an emptied one is `null`. */
export function leadPatch(initial: FormState, form: FormState) {
  const changed = <K extends keyof FormState>(key: K) => !same(initial[key], form[key]);
  const properties = [
    ...new Set([...Object.keys(initial.customProperties), ...Object.keys(form.customProperties)]),
  ].filter((id) => !same(initial.customProperties[id], form.customProperties[id]));
  const address = addressPayload(form.address);

  return {
    ...(changed('firstName') && { firstName: form.firstName.trim() }),
    ...(changed('lastName') && { lastName: form.lastName.trim() }),
    ...(changed('email') && { email: form.email.trim() }),
    ...(changed('phone') && { phone: form.phone || null }),
    ...(!same(addressPayload(initial.address), address) && { address: address ?? null }),
    ...(changed('lifecycleStage') && { lifecycleStage: form.lifecycleStage || undefined }),
    ...(changed('companyId') && { companyId: form.companyId || null }),
    ...(changed('ownerIds') && { ownerIds: form.ownerIds as Id<'users'>[] }),
    ...(changed('isRedFlagged') && { isRedFlagged: form.isRedFlagged }),
    ...(changed('comment') && { comment: form.comment || null }),
    ...(properties.length > 0 && {
      customPropertyPatch: Object.fromEntries(
        properties.map((id): [string, PropertyValue | null] => [
          id,
          form.customProperties[id] ?? null,
        ]),
      ),
    }),
  };
}

export const identitySchema = z.object({
  firstName: z.string().trim().min(1, 'Le prénom est requis.'),
  lastName: z.string().trim().min(1, 'Le nom est requis.'),
  email: z
    .string()
    .trim()
    .min(1, 'L’e-mail est requis.')
    .pipe(z.email({ error: EMAIL_ERROR_MESSAGES.invalid })),
});
type Identity = z.infer<typeof identitySchema>;
export type RequiredField = keyof Identity;
export type FieldErrors = Partial<Record<RequiredField, string>>;

export function toFieldErrors(error: z.ZodError<Identity>): FieldErrors {
  const { fieldErrors } = z.flattenError(error);
  const errors: FieldErrors = {};
  for (const field of Object.keys(identitySchema.shape) as RequiredField[]) {
    const message = fieldErrors[field]?.[0];
    if (message) errors[field] = message;
  }
  return errors;
}
