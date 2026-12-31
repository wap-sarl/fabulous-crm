import { expect, test } from 'bun:test';
import { buildRows } from '../../src/features/imports/lib/buildRows';

test('a contact without a full address keeps its place, one with it keeps the address alone', () => {
  const mapping = ['firstname', 'lastname', 'street', 'postalcode', 'city'];
  const { rows } = buildRows(
    'lead',
    [
      mapping,
      ['Bob', 'Marley', '', '', 'Lyon'],
      ['Bob', 'Marley', '1 rue A', '69003', 'Lyon'],
      ['Bob', 'Marley', '', '', ''],
    ],
    mapping,
    { userByEmail: new Map(), lifecycleStageByName: new Map() },
    [],
  );
  expect(rows[0].data?.place).toEqual({ country: 'FR', postalCode: '', city: 'Lyon' });
  expect(rows[1].data?.address).toMatchObject({ postalCode: '69003', city: 'Lyon' });
  expect(rows[1].data?.place).toBeUndefined();
  expect(rows[2].data?.place).toBeUndefined();
});
