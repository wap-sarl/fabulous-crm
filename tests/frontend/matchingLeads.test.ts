import { applyRecipientFilter } from '../../src/features/leads/lib/leadFilters';
import { evalFilter } from '../../convex/lib/filters/matching';
import type { LeadAdvancedFilter, LeadStandardField } from '../../convex/_lib/validators/filters';
import { describe, expect, test } from 'bun:test';
import { countMatchingLeads } from '../../src/features/leads/lib/matchingLeads';

const page = (leads: number, withEmail: number, withPhone: number, cursor: string | null) => ({
  leadIds: Array.from({ length: leads }),
  withEmail,
  withPhone,
  cursor,
});

describe('counting the leads that match a filter', () => {
  test('the pages are added up, each asked with the cursor the one before gave', async () => {
    const pages = { start: page(3, 2, 1, 'a'), a: page(0, 0, 0, 'b'), b: page(2, 2, 2, null) };
    const asked: (string | null)[] = [];
    const count = await countMatchingLeads(
      async (cursor) => {
        asked.push(cursor);
        return pages[(cursor ?? 'start') as keyof typeof pages];
      },
      () => false,
    );
    expect(count).toEqual({ total: 5, withEmail: 4, withPhone: 3 });
    expect(asked).toEqual([null, 'a', 'b']);
  });

  test('no lead at all is a count of nothing, in one page', async () => {
    expect(
      await countMatchingLeads(
        async () => page(0, 0, 0, null),
        () => false,
      ),
    ).toEqual({ total: 0, withEmail: 0, withPhone: 0 });
  });

  test('a count nobody waits for any more stops after the page it was on, and gives nothing', async () => {
    let asked = 0;
    const count = await countMatchingLeads(
      async () => {
        asked++;
        return page(1, 1, 1, 'more');
      },
      () => asked >= 2,
    );
    expect(count).toBeNull();
    expect(asked).toBe(2);
  });

  test('a page that fails is a failure of the count', async () => {
    await expect(
      countMatchingLeads(
        async () => {
          throw new Error('lost');
        },
        () => false,
      ),
    ).rejects.toThrow('lost');
  });
});

test('campaign defaults preserve either name branch and require consent in both', () => {
  const names: LeadAdvancedFilter = {
    combinator: 'or',
    groups: [
      {
        combinator: 'or',
        rules: ['Nicolas', 'Julie'].map((value) => ({
          field: { kind: 'standard', field: 'firstName' },
          operator: 'contains',
          value,
        })),
      },
    ],
  };
  const filter = applyRecipientFilter(names, 'email', 'marketing');
  const matches = (firstName: string, consent: boolean, email = 'contact@example.com') => {
    const values: Partial<Record<LeadStandardField, string | string[]>> = {
      firstName,
      email,
      marketingConsent: consent ? ['email'] : [],
    };
    return evalFilter(
      (field) => (field.kind === 'standard' ? values[field.field] : undefined),
      filter,
    );
  };
  expect(matches('Nicolas', true)).toBe(true);
  expect(matches('Julie', true)).toBe(true);
  expect(matches('Anne', true)).toBe(false);
  expect(matches('Julie', false)).toBe(false);
  expect(matches('Nicolas', true, '')).toBe(false);
  expect(applyRecipientFilter(filter, 'email', 'marketing')).toEqual(filter);
});

test('a phone constraint from Leads survives campaign initialization and a message type change', () => {
  const fromLeads: LeadAdvancedFilter = {
    combinator: 'and',
    groups: [
      {
        combinator: 'and',
        rules: [
          {
            field: { kind: 'standard', field: 'phone' },
            operator: 'isNotEmpty',
          },
        ],
      },
    ],
  };
  const filter = applyRecipientFilter(fromLeads, 'email', 'marketing', undefined, 'initial');
  expect(applyRecipientFilter(filter, 'email', 'marketing', undefined, 'initial')).toEqual(filter);
  const changed = applyRecipientFilter(filter, 'email', 'transactional');
  expect(changed.groups[0].rules.map((rule) => rule.field)).toEqual([
    { kind: 'standard', field: 'email' },
    { kind: 'standard', field: 'phone' },
  ]);
});
