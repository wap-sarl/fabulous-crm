import { describe, expect, test } from 'bun:test';
import { fromLead, leadPatch } from '../../src/features/leads/lib/leadForm';
import type { LeadRow } from '../../src/features/leads/types';

const address = {
  country: 'FR',
  streetNumber: '12',
  street: 'Rue des Lilas',
  postalCode: '75001',
  city: 'Paris',
};
const lead = (fields: Partial<LeadRow> = {}) =>
  ({
    firstName: 'Jean',
    lastName: 'Dupont',
    email: 'jean@example.com',
    ownerIds: [],
    isRedFlagged: false,
    ...fields,
  }) as unknown as LeadRow;

describe('what the form of a lead sends', () => {
  test('a field left as it was is omitted, empty ones included', () => {
    const initial = fromLead(lead());
    expect(leadPatch(initial, { ...initial })).toEqual({});
    expect(leadPatch(initial, { ...initial, lastName: ' Durand ' })).toEqual({
      lastName: 'Durand',
    });
    const filled = fromLead(lead({ phone: '+33612345678', address, comment: 'Rappeler' }));
    expect(leadPatch(filled, { ...filled, isRedFlagged: true })).toEqual({ isRedFlagged: true });
  });

  test('an emptied field is cleared', () => {
    const initial = fromLead(
      lead({
        phone: '+33612345678',
        address,
        comment: 'Rappeler',
        companyId: 'acme' as LeadRow['companyId'],
      }),
    );
    const emptied = {
      ...initial,
      phone: '',
      comment: '',
      companyId: '' as const,
      address: { country: 'FR', streetNumber: '', street: '', postalCode: '', city: '' },
    };
    expect(leadPatch(initial, emptied)).toEqual({
      phone: null,
      address: null,
      comment: null,
      companyId: null,
    });
  });

  test('only the custom properties that changed are named', () => {
    const initial = fromLead(
      lead({ customProperties: { source: 'salon', size: 12, tags: ['a'] } }),
    );
    expect(
      leadPatch(initial, {
        ...initial,
        customProperties: { size: 13, tags: ['a'], job: 'nurse' },
      }),
    ).toEqual({ customPropertyPatch: { source: null, size: 13, job: 'nurse' } });
  });
});
