import { parsePhoneNumberFromString } from 'libphonenumber-js';

/** The number a SMS is sent to, international and without its `+`: what the providers take and what their webhooks give back. A CSV import can store a national format, hence FR as the default region. */
export function smsRecipientOf(phone: string | undefined): string | null {
  if (!phone) return null;
  const parsed = parsePhoneNumberFromString(phone, 'FR');
  if (!parsed?.isValid()) return null;
  return parsed.number.replace(/^\+/, '');
}
