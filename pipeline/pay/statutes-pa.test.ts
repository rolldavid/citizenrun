import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import {
  PA_COLUMNS,
  PA_EXECUTIVES,
  PA_ISSUE,
  paFirstClassCommissionersMaxCents,
} from './pennsylvania-salary.ts';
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

describe('Pennsylvania First Class Township pay caps and 59-county officer benefits', () => {
  async function loadGroundedPa(keys: readonly string[]): Promise<readonly StatutePayRow[]> {
    const file = await loadStatutePayFile('PA');
    if (!file) throw new Error('Missing PA statute pay file');
    const selected = file.entries.filter((e) => keys.includes(e.key));
    const now = '2026-12-29T00:00:00.000Z';
    return selected.map((entry) => {
      const grounded: StatutePayRow['grounded'] = {};
      if (entry.pay_max !== null) {
        grounded['pay_max'] = { grounded: true, checked_at: now, reason: 'grounded' };
      }
      if (entry.benefits?.health) {
        grounded['benefits.health'] = { grounded: true, checked_at: now, reason: 'grounded' };
      }
      if (entry.benefits?.retirement) {
        grounded['benefits.retirement'] = { grounded: true, checked_at: now, reason: 'grounded' };
      }
      return { ...entry, state: 'PA', grounded };
    });
  }

  it('applies 73 Pa.C.S. § 2103 caps to First Class Townships (including >= 45,000 formula) and keeps Second Class caps separate', async () => {
    const file = await loadStatutePayFile('PA');
    expect(file).not.toBeNull();
    const keys = (file?.entries ?? [])
      .filter(
        (e) =>
          e.key.startsWith('pa-township-supervisors-') ||
          e.key.startsWith('pa-first-class-township-'),
      )
      .map((e) => e.key);
    const statute = await loadGroundedPa(keys);

    const evalTownship = (templateKey: string, officeType: string, population: number) =>
      officePay({
        office: {
          source_key: 'fixture',
          jurisdiction_key: 'census:174437',
          jurisdiction_kind: 'township',
          special_district_function: null,
          unit_name: 'Upper Darby township',
          population,
          office_type_id: officeType,
          template_key: templateKey,
          title: 'Fixture',
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: new Date('2026-12-29'),
      });

    // Under 45,000: First Class Township cites 73 Pa.C.S. § 2103, not 53 P.S. § 65606.
    const mid = evalTownship('first-class-township-commissioners', 'township-board', 20_000);
    expect(mid.columns.pay_max_annual_cents).toBe(691_500);
    expect(mid.meta['pay_max_cents']?.rule_citation).toContain('73 Pa.C.S. § 2103(a)(4)');

    // 45,000 or more: $210 per 1,000 residents or fraction of 1,000 (Upper Darby ~82,795 -> 83 * $210 = $17,430).
    const large = evalTownship('first-class-township-commissioners', 'township-board', 82_795);
    expect(paFirstClassCommissionersMaxCents(82_795)).toBe(1_743_000);
    expect(large.columns.pay_max_annual_cents).toBe(1_743_000);
    expect(large.meta['pay_max_cents']?.rule_citation).toContain('73 Pa.C.S. § 2103(a)(7)');

    // Second Class Township supervisors at 82,795 still get 53 P.S. § 65606(a) $8,385.
    const secondClass = evalTownship('township-supervisors', 'township-board', 82_795);
    expect(secondClass.columns.pay_max_annual_cents).toBe(838_500);
    expect(secondClass.meta['pay_max_cents']?.rule_citation).toContain('53 P.S. § 65606(a)');

    // First Class Township tax collector $10,000 township-paid cap (Act 394 § 34(a)).
    const collector = evalTownship(
      'first-class-township-tax-collector',
      'township-officer',
      20_000,
    );
    expect(collector.columns.pay_max_annual_cents).toBe(1_000_000);
    expect(collector.meta['pay_max_cents']?.rule_citation).toContain('5511.34(a)');
  });

  it('applies conditional county officer benefits to the 59 County Code counties and excludes auditors and home-rule counties', async () => {
    const statute = await loadGroundedPa(['pa-county-officers-benefits']);

    const evalCounty = (unitName: string, templateKey: string, officeType: string) =>
      officePay({
        office: {
          source_key: 'fixture',
          jurisdiction_key: 'census:173700',
          jurisdiction_kind: 'county',
          special_district_function: null,
          unit_name: unitName,
          population: 250_000,
          office_type_id: officeType,
          template_key: templateKey,
          title: 'Fixture',
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: new Date('2026-12-29'),
      });

    // Non-home-rule County Code officer gets conditional health + retirement with explicit "where the county offers" citation.
    const bucksSheriff = evalCounty('Bucks County', 'sheriff', 'sheriff');
    expect(bucksSheriff.columns.benefits).toEqual(['health', 'retirement']);
    expect(bucksSheriff.meta['benefits']?.rule_citation).toContain(
      'where the county offers a plan',
    );
    expect(bucksSheriff.meta['benefits']?.rule_citation).toContain('1,000 hours');

    // County auditors (paid per diem) are excluded.
    const armstrongAuditors = evalCounty(
      'Armstrong County',
      'sixth-seventh-class-auditors-a',
      'county-row-other',
    );
    expect(armstrongAuditors.columns.benefits).toBeNull();

    // All eight home-rule counties are excluded.
    for (const homeRule of [
      'Allegheny County',
      'Delaware County',
      'Erie County',
      'Lackawanna County',
      'Lehigh County',
      'Luzerne County',
      'Northampton County',
      'Philadelphia County',
    ]) {
      expect(evalCounty(homeRule, 'sheriff', 'sheriff').columns.benefits, homeRule).toBeNull();
    }
  });
});
