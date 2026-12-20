import { describe, expect, it } from 'vitest';
import { holder, office, person } from '../../bundle/testing/rows.ts';
import { wikidataReceipts } from './wikidata-retention.ts';
import { cityRef, EDITION, JURISDICTION, MAYOR, STATE } from './zz-local.fixtures.ts';

const ref = cityRef(MAYOR, 'mayor');
const seat = office(MAYOR, {
  office_type_id: 'mayor',
  jurisdiction_key: JURISDICTION,
  district_key: ref.district_key,
});
const key = 'wikidata:Q999000123';
const proof = {
  confidence: 'medium',
  quote: 'Q999000123 Example Fixture: position held Q999000124',
  source_url: 'https://www.wikidata.org/wiki/Q999000123',
  checked_at: '2026-11-26T00:00:00.000Z',
} as const;
const pair = holder(MAYOR, key, { field_meta: { person: proof } });
const base = {
  now: new Date('2026-11-27T00:00:00Z'),
  state: STATE,
  edition: EDITION,
  refs: [ref],
  offices: [seat],
  holders: [pair],
  people: [person(key)],
  excluded: new Set<string>(),
};

describe('wikidataReceipts', () => {
  it('withholds a vacancy, competing holder, conflicting proof or expired or future assignment', () => {
    expect(wikidataReceipts(base).size).toBe(1);
    expect(wikidataReceipts({ ...base, excluded: new Set([MAYOR]) }).size).toBe(0);
    expect(wikidataReceipts({ ...base, holders: [pair, holder(MAYOR, 'other')] }).size).toBe(0);
    for (const change of [
      { until: '2026-11-26' },
      { term_end: '2026-11-27' },
      { since: '2026-11-28' },
      { field_meta: { person: { ...proof, source_url: 'https://example.org' } } },
      {
        field_meta: {
          person: {
            ...proof,
            conflict: [
              {
                value: 'Different',
                quote: null,
                source_url: 'https://example.org',
                checked_at: proof.checked_at,
              },
            ],
          },
        },
      },
      { field_meta: { person: { ...proof, checked_at: '2026-11-27T00:00:01.000Z' } } },
    ])
      expect(wikidataReceipts({ ...base, holders: [{ ...pair, ...change }] }).size).toBe(0);
  });
  it('requires a single non-placeholder office, corresponding person and the same listing and proof', () => {
    for (const offices of [
      [],
      [seat, seat],
      [{ ...seat, placeholder: true }],
      [{ ...seat, seats: 2 }],
      [{ ...seat, district_key: 'different' }],
    ])
      expect(wikidataReceipts({ ...base, offices }).size).toBe(0);
    expect(wikidataReceipts({ ...base, people: [] }).size).toBe(0);
    const keys = (input: Parameters<typeof wikidataReceipts>[0]) => [
      ...wikidataReceipts(input).keys(),
    ];
    expect(keys({ ...base, edition: 'different' })).not.toEqual(keys(base));
    expect(
      keys({
        ...base,
        holders: [{ ...pair, field_meta: { person: { ...proof, quote: 'A different position' } } }],
      }),
    ).not.toEqual(keys(base));
  });
});
