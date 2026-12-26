import type { Doc } from '../../_generated/dataModel';
import { slugOf } from '../../_lib/text';

export function normalizeSearchText(raw: string): string {
  return slugOf(raw, ' ');
}

/** The searchText value a lead document should carry. */
export function leadSearchText(
  lead: Pick<Doc<'leads'>, 'firstName' | 'lastName' | 'email' | 'phone'>,
  companyName?: string,
): string {
  const parts = [
    lead.firstName,
    lead.lastName,
    lead.email ?? '',
    lead.phone ?? '',
    companyName ?? '',
  ];
  // The phone is also indexed squashed to digits, so a full number pasted with or without separators matches.
  const digits = (lead.phone ?? '').replace(/\D/g, '');
  if (digits) parts.push(digits);
  return normalizeSearchText(parts.join(' '));
}

/** The index can return hits on just one word. Require every word, with
 * typeahead on the last, and match an email query within the email alone. */
export function leadSearch(raw = '') {
  const input = raw.trim().toLowerCase();
  const term = normalizeSearchText(input);
  const terms = term.split(' ');
  const matches = (lead: Doc<'leads'>) => {
    if (!input) return true;
    if (!term) return false;
    if (input.includes('@')) return lead.email?.toLowerCase().includes(input) ?? false;
    if (terms.length === 1) return true;
    const words = lead.searchText?.split(' ') ?? [];
    return terms.every((token, i) =>
      i === terms.length - 1 ? words.some((word) => word.startsWith(token)) : words.includes(token),
    );
  };
  return { term, matches, empty: !!input && !term };
}
