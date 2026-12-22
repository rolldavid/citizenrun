import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { dataDir } from '../lib/paths.ts';
import { entryOffices } from '../stages/expand/offices.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { cachedPayInForce } from './appropriations.ts';
import { isWestVirginiaCourt, westVirginiaSalary } from './west-virginia-salary.ts';

let template: StateTemplate;
beforeAll(async () => {
  template = (
    await fragmentTemplateForTest(join(dataDir(), 'templates', 'wv', 'courts.yaml'), {
      stubKinds: { municipality: 'city' },
    })
  ).template;
});

function expand(today: string, grounded = true) {
  const now = new Date(today);
  const mark = {
    grounded,
    checked_at: now.toISOString(),
    text_sha256: null,
    reason: grounded ? ('grounded' as const) : ('refused' as const),
  };
  const rows = [...template.statewide, ...template.government_types.flatMap((t) => t.offices)];
  return rows
    .filter(
      (entry) =>
        entry.pay && 'source_url' in entry.pay && isWestVirginiaCourt(entry.pay.source_url),
    )
    .flatMap((entry) => {
      const county = entry.key.startsWith('magistrate-');
      return entryOffices(
        template,
        entry,
        'office',
        {
          jurisdictionKey: county ? 'census:fixture' : 'state:WV',
          jurisdictionName: county ? 'Fixture County' : 'West Virginia',
          jurisdictionKind: county ? 'county' : 'state',
          ownDistrictKey: county ? 'tiger:county:54001' : 'tiger:state:54',
          exactViaKeys: [],
          placeGeoid: null,
          countyGeoid: county ? '54001' : null,
          population: null,
          party: null,
          statewide: !county,
        },
        {
          out: {
            state: 'WV',
            schema_version: 1,
            template,
            grounded: { 'office.pay': mark },
            checked_at: now.toISOString(),
          },
          state: 'WV',
          today,
          now,
          rules: null,
          relevanceDefaults: new Map(),
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      ).drafts;
    });
}

describe('West Virginia judicial changes on July 1', () => {
  it.each([
    ['2027-06-30', 149600, 142500, 138600, 103950, 63250],
    ['2027-07-01', 154600, 147500, 143600, 113950, 70000],
    ['2028-06-30', 154600, 147500, 143600, 113950, 70000],
    ['2028-07-01', 159600, 152500, 148600, 118950, null],
  ] as const)(
    'uses only the applicable pay on %s without applying it to every filing year',
    (today, supreme, appeal, circuit, family, magistrate) => {
      const offices = expand(today);
      expect(offices).toHaveLength(114);
      for (const { office, ref } of offices) {
        const key = ref.template_key ?? '';
        const amount = key.startsWith('supreme-')
          ? supreme
          : key.startsWith('intermediate-')
            ? appeal
            : key.startsWith('circuit-')
              ? circuit
              : key.startsWith('family-')
                ? family
                : magistrate;
        const cents = amount === null ? null : amount * 100;
        expect(office.pay_annual_cents, key).toBe(cents);
        expect(ref.pay_annual_cents).toBeNull();
        if (cents === null) continue;
        const proof = office.field_meta['pay_annual_cents'];
        const valid = (day: string) => cachedPayInForce(proof, day, cents, office.office_type_id);
        expect(valid(today)).toBe(true);
        expect(valid(today < '2027-07-01' ? '2027-07-01' : '2027-06-30')).toBe(false);
        expect(valid(today < '2028-07-01' ? '2028-07-01' : '2028-06-30')).toBe(false);
        if (today >= '2027-07-01')
          expect(proof?.rule_citation).toContain(
            today < '2028-07-01' ? '2027-07-01' : '2028-07-01',
          );
      }
    },
  );
  it('withholds unverified raises and rates beyond their reviewed periods', () => {
    for (const offices of [
      expand('2027-07-01', false),
      expand('2028-07-01', false),
      expand('2029-07-01'),
    ]) {
      expect(offices.every(({ office }) => office.pay_amount_cents === null)).toBe(true);
    }
  });
  it('keeps the earlier citation valid only for the earlier rate and checks role and year', () => {
    const source_url = 'https://code.wvlegislature.gov/51-2-13/';
    const quote =
      'beginning July 1, 2022, the annual salary of a circuit court judge shall be $138,600';
    const current = { source_url, quote };
    expect(cachedPayInForce(current, '2027-06-30', 13_860_000, 'trial-judge')).toBe(true);
    expect(cachedPayInForce(current, '2027-07-01', 13_860_000, 'trial-judge')).toBe(false);
    expect(cachedPayInForce(current, '2027-07-01', 14_360_000, 'trial-judge')).toBe(false);
    const row = template.statewide.find((e) => e.key === 'circuit-judge-1')?.pay;
    if (!row || !('quote' in row)) throw Error('Missing circuit salary');
    const inJuly = (text: string, key: string) =>
      westVirginiaSalary(source_url, text, '2027-07-01', 'trial-judge', key);
    expect(inJuly(row.quote, 'circuit-judge-31')).toBeNull();
    expect(inJuly(row.quote, 'family-court-judge-1')).toBeNull();
    expect(inJuly(row.quote.replace('2027', '2029'), 'circuit-judge-1')).toBeNull();
    expect(inJuly(row.quote.replace('143,600', '145,600'), 'circuit-judge-1')).toBeNull();
  });
});
