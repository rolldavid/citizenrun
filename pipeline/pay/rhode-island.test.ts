import { describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { loadStatutePayFile } from './data-files.ts';
import { cachedPayInForce, maximumInForce, payForRules } from './appropriations.ts';
import { RI_CURRENT, RI_NEXT, RI_TITLE, RI_LIMIT } from './rhode-island.ts';
import type { StatutePayRow } from './schema.ts';

const file = await loadStatutePayFile('RI');
if (!file) throw new Error('Missing Rhode Island rates');
const { entries } = file;
const fixture = (next: boolean) =>
  [
    RI_TITLE,
    next
      ? 'Lt. Governor, Secretary of State, General Treasurer * 531 F $154,011.00'
      : 'Lt. Governor, Secretary of State, General Treasurer * 531 F $137,510.00',
    next ? 'Attorney General * 535 F $163,640.00' : 'Attorney General * 535 F $146,107.00',
    next ? 'Governor * 527 F $182,890.00' : 'Governor * 527 F $163,295.00',
    next ? '* Effective January 1, 2027' : '* Effective January 1, 2023',
    RI_LIMIT,
  ].join(' ');
async function ground(page = fixture(false)) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, {
    [RI_CURRENT]: { body: page, contentType: 'text/plain' },
    [RI_NEXT]: { body: fixture(true), contentType: 'text/plain' },
  });
  const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-21') });
  return groundStatutes(ctx, 'RI', entries, { rows: [], pages: [] });
}
const result = await ground();
const check = (
  key: string,
  type: string,
  date: string,
  statute: readonly StatutePayRow[] = result.rows,
) =>
  officePay({
    office: {
      state: 'RI',
      source_key: 'fixture',
      jurisdiction_kind: 'state',
      jurisdiction_key: 'state:RI',
      unit_name: 'Rhode Island',
      template_key: key,
      office_type_id: type,
      special_district_function: null,
      title: 'Fixture',
      population: null,
      placeholder: false,
    },
    inputs: { statute, register: [] },
    now: new Date(date),
    county: null,
    template: [],
  });
describe('Rhode Island executive salaries and limits', () => {
  it('requires the exact rate, date, grade qualifications and annual schedule', async () => {
    expect(result.rows).toHaveLength(10);
    expect(result.counts['statute_quote_ungrounded']).toBe(0);
    for (const part of [RI_LIMIT, RI_TITLE, 'January 1, 2023']) {
      const changed = await ground(fixture(false).replace(part, 'not on this edition'));
      expect(changed.counts['statute_quote_ungrounded']).toBe(5);
    }
  });
  it.each([
    ['lieutenant-governor', 'statewide-executive-other', 13751000, 15401100],
    ['secretary-of-state', 'secretary-of-state', 13751000, 15401100],
    ['general-treasurer', 'state-treasurer', 13751000, 15401100],
    ['attorney-general', 'attorney-general', 14610700, 16364000],
  ] as const)(
    'applies only the verified %s amount and never assumes a filing salary',
    (key, type, current, next) => {
      for (const [day, expected] of [
        ['2026-06-30', null],
        ['2026-07-01', current],
        ['2026-12-31', current],
        ['2027-01-01', current],
        ['2027-01-04', current],
        ['2027-01-05', next],
        ['2027-12-31', next],
        ['2028-01-01', null],
      ] as const) {
        const { meta, columns } = check(key, type, day);
        expect(columns.pay_annual_cents, day).toBe(expected);
        expect(columns.pay_max_cents).toBeNull();
        if (expected === null) continue;
        const proof = meta['pay_annual_cents'];
        expect(proof?.source_url).toBe(expected === current ? RI_CURRENT : RI_NEXT);
        expect(cachedPayInForce(proof, day, expected, type)).toBe(true);
        expect(cachedPayInForce(proof, day, expected + 1, type)).toBe(false);
        expect(payForRules(expected, proof?.source_url)).toBeNull();
      }
    },
  );
  it('keeps grade 527 solely a maximum and rejects assigning it as pay', () => {
    for (const [day, limit] of [
      ['2026-12-31', 16329500],
      ['2027-01-04', 16329500],
      ['2027-01-05', 18289000],
      ['2028-01-01', null],
    ] as const) {
      const { columns, meta } = check('governor', 'governor', day);
      expect(columns).toMatchObject({
        pay_amount_cents: null,
        pay_annual_cents: null,
        pay_max_cents: limit,
        pay_max_annual_cents: limit,
      });
      if (limit !== null) expect(maximumInForce(meta['pay_max_cents']?.source_url, day)).toBe(true);
    }
    const misplaced = result.rows.map((r) =>
      r.pay_max && r.grounded.pay_max
        ? {
            ...r,
            grounded: { pay: r.grounded.pay_max },
            pay: { ...r.pay_max, kind: 'salary' as const, period: 'year' as const },
            pay_max: null,
          }
        : r,
    );
    expect(
      check('governor', 'governor', '2026-12-21', misplaced).columns.pay_amount_cents,
    ).toBeNull();
    expect(check('state-house', 'state-house', '2026-12-21').columns.pay_max_cents).toBeNull();
    expect(
      check('governor', 'statewide-executive-other', '2026-12-21').columns.pay_amount_cents,
    ).toBeNull();
    expect(maximumInForce(RI_CURRENT, '2027-01-04')).toBe(true);
    expect(maximumInForce(RI_CURRENT, '2027-01-05')).toBe(false);
    expect(maximumInForce(RI_NEXT, '2027-01-04')).toBe(false);
    expect(maximumInForce(RI_NEXT, '2028-01-01')).toBe(false);
  });
});
