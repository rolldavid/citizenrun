import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import { PA_COLUMNS, PA_EXECUTIVES, PA_ISSUE } from './pennsylvania-salary.ts';
import type { StatutePayRow } from './schema.ts';

async function grounded(header = PA_COLUMNS, edition = PA_ISSUE) {
  const file = await loadStatutePayFile('PA');
  if (!file) throw Error('Missing Pennsylvania rates');
  const entries = file.entries.filter((r) => r.pay?.source_url === PA_EXECUTIVES);
  const body = [header, ...entries.map((r) => r.pay?.quote), edition].join('\n');
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, { [PA_EXECUTIVES]: { body, contentType: 'text/plain' } });
  const ctx = fixtureContext({ fetcher, bucket, now: new Date('2026-12-21') });
  const result = await groundStatutes(ctx, 'PA', entries, { rows: [], pages: [] });
  return result.rows;
}

let rows: readonly StatutePayRow[];
beforeAll(async () => {
  rows = await grounded();
});

function rate(key: string, type: string, date: string, statute = rows, placeholder = false) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:PA',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Pennsylvania',
      population: null,
      office_type_id: type,
      template_key: key,
      title: 'Fixture',
      placeholder,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(date),
  });
}

describe('Pennsylvania Office of the Budget annual columns', () => {
  it('places just the five elected executives, rejecting previous-year cached amounts at turnover', async () => {
    const expected = new Map<string, readonly [number, number]>([
      ['governor', [25_387_000, 26_453_300]],
      ['lieutenant-governor', [21_324_800, 22_220_400]],
      ['state-treasurer', [21_121_900, 22_009_000]],
      ['auditor-general', [21_121_900, 22_009_000]],
      ['attorney-general', [21_121_900, 22_009_000]],
    ]);
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/pa/statewide.yaml'),
    );
    expect(rows).toHaveLength(5);
    for (const { key, office_type: type } of template.statewide) {
      const amounts = expected.get(key);
      const current = rate(key, type, '2026-12-31');
      const next = rate(key, type, '2027-01-01');
      if (!amounts) {
        expect(current.columns.pay_amount_cents).toBeNull();
        expect(next.columns.pay_amount_cents).toBeNull();
        continue;
      }
      expected.delete(key);
      expect(current.columns.pay_annual_cents).toBe(amounts[0]);
      expect(next.columns.pay_annual_cents).toBe(amounts[1]);
      const proof = current.meta['pay_annual_cents'];
      expect(proof?.source_url).toBe(PA_EXECUTIVES);
      expect(proof?.rule_citation).toContain('January 1, 2026');
      expect(next.meta['pay_annual_cents']?.rule_citation).toContain('January 1, 2027');
      expect(cachedPayInForce(proof, '2027-01-01', amounts[0], type)).toBe(false);
      expect(cachedPayInForce(next.meta['pay_annual_cents'], '2027-12-31', amounts[1], type)).toBe(
        true,
      );
      expect(cachedPayInForce(next.meta['pay_annual_cents'], '2028-01-01', amounts[1], type)).toBe(
        false,
      );
      expect(payForRules(amounts[1], PA_EXECUTIVES)).toBeNull();
      expect(rate(key, type, '2028-01-01').columns.pay_amount_cents).toBeNull();
      expect(rate(key, type, '2025-12-31').columns.pay_amount_cents).toBeNull();
      expect(rate(key, type, '2027-01-01', rows, true).columns.pay_amount_cents).toBeNull();
    }
    expect(expected.size).toBe(0);
  });

  it('requires both year headers, the reviewed edition and exact office even on a reused URL', async () => {
    for (const wrong of [
      await grounded(PA_COLUMNS.replace('2026', '2028')),
      await grounded(PA_COLUMNS, PA_ISSUE.replace('2026', '2027')),
      rows.map((r) => ({ ...r, grounded: {} })),
    ])
      expect(rate('governor', 'governor', '2027-01-01', wrong).columns.pay_kind).toBeNull();
    const swapped = rows.map((r) =>
      r.pay && r.key === 'pa-lieutenant-governor'
        ? {
            ...r,
            pay: { ...r.pay, quote: r.pay.quote.replace('Lieutenant Governor', 'Auditor General') },
          }
        : r,
    );
    expect(
      rate('lieutenant-governor', 'statewide-executive-other', '2027-07-01', swapped).columns
        .pay_kind,
    ).toBeNull();
    expect(rate('governor', 'statewide-executive-other', '2027-07-01').columns.pay_kind).toBeNull();
  });
});
