import { beforeAll, describe, expect, it } from 'vitest';
import { textSha256 } from '../crawlers/text-store.ts';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { cachedPayInForce, KY_CLERKS_FY27, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const now = new Date('2026-12-20');
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('KY');
  if (!file) throw Error('Missing Kentucky pay file');
  rows = file.entries
    .filter((row) => row.pay?.source_url === KY_CLERKS_FY27)
    .map((entry) => ({
      ...entry,
      state: 'KY',
      grounded: { pay: { grounded: true, reason: 'grounded', checked_at: now.toISOString() } },
    }));
});
const clerk = (
  name: string,
  key = 'circuit-court-clerk',
  city = false,
  date = now,
  statute = rows,
) =>
  officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'census:000002',
      jurisdiction_kind: city ? 'city' : 'county',
      template_key: key,
      office_type_id: 'county-row-other',
      unit_name: name,
      title: 'Circuit Court Clerk',
      special_district_function: null,
      population: 999_999,
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: date,
  });

describe('Kentucky circuit clerks, FY2027', () => {
  it('matches every county to its published group and annual column, regardless of newer estimates', () => {
    const assignments: string[] = [];
    for (const row of rows) {
      const label = row.applies_to.name_pattern;
      if (!label || !row.pay) throw Error('Missing scope or rate');
      const names = label.startsWith('^(?:')
        ? label.slice(4, -') County$'.length).split('|')
        : [label.includes('Fayette') ? 'Fayette' : 'Jefferson'];
      const city = row.applies_to.jurisdiction_kind === 'city';
      const [group, , monthly, annual] = row.pay.quote.split(' ');
      expect(row.pay.amount_cents).toBe(Number(annual?.replace(/[,.]/g, '')));
      expect(row.pay.amount_cents).toBe(12 * Number(monthly?.replace(/[,.]/g, '')));
      for (const name of names) {
        const key = (city ? name.toLowerCase() + '-' : '') + 'circuit-court-clerk';
        const unit = city ? label.slice(1, -1) : name + ' County';
        const result = clerk(unit, key, city);
        expect(result.columns.pay_annual_cents, unit).toBe(row.pay.amount_cents);
        expect(result.conflicts).toEqual([]);
        assignments.push(name.toUpperCase() + ':' + String(group));
      }
    }
    // Sorted COUNTY:group pairs taken independently from the published three-page PDF.
    expect(assignments).toHaveLength(120);
    expect(textSha256(assignments.sort().join('|'))).toBe(
      '661df8b27431a6508d67d6089eb5a12e957964cccc5f2ddbda25c91d2dfd3126',
    );
  });
  it('requires the exact office and correct jurisdiction for consolidated governments', () => {
    const lex = 'Lexington-Fayette urban county';
    const lou = 'Louisville/Jefferson County metro government';
    expect(clerk(lex, 'fayette-circuit-court-clerk', true).columns.pay_annual_cents).toBe(
      13_880_928,
    );
    expect(clerk(lou, 'jefferson-circuit-court-clerk', true).columns.pay_annual_cents).toBe(
      14_573_520,
    );
    for (const example of [
      clerk(lex, 'jefferson-circuit-court-clerk', true),
      clerk(lou, 'jefferson-circuit-court-clerk'),
      clerk('Fayette County'),
      clerk('Jefferson County'),
      clerk('Adair County', 'county-clerk'),
      clerk('Adair County', 'circuit-court-clerk', true),
      clerk('Adair County District'),
    ])
      expect(example.columns.pay_kind).toBeNull();
  });
  it('checks both ends of the fiscal year and withholds the rate from filing formulas', () => {
    const proof = clerk('Adair County').meta['pay_annual_cents'];
    expect(proof?.source_url).toBe(KY_CLERKS_FY27);
    expect(payForRules(10_419_024, proof?.source_url)).toBeNull();
    for (const [day, valid] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(
        clerk('Adair County', 'circuit-court-clerk', false, new Date(day)).columns.pay_annual_cents,
      ).toBe(valid ? 10_419_024 : null);
      expect(cachedPayInForce(proof, day, 10_419_024)).toBe(valid);
    }
  });
  it('withdraws previously checked rates if only the rate quotes still ground without the county table', async () => {
    const body = rows.map((r) => r.pay?.quote).join('\n');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, { [KY_CLERKS_FY27]: { body, contentType: 'text/plain' } });
    const file = await loadStatutePayFile('KY');
    const entries = file?.entries.filter((r) => r.pay?.source_url === KY_CLERKS_FY27) ?? [];
    const checked = await groundStatutes(fixtureContext({ bucket, fetcher, now }), 'KY', entries, {
      rows,
      pages: [],
    });
    expect(checked.review).toHaveLength(rows.length);
    expect(checked.rows.every((row) => row.grounded.pay?.grounded === false)).toBe(true);
    expect(
      clerk('Adair County', 'circuit-court-clerk', false, now, [...checked.rows]).columns.pay_kind,
    ).toBeNull();
    expect(fetcher.requests).toHaveLength(1);
  });
});
