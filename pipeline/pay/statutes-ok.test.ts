import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { dataDir } from '../lib/paths.ts';
import { officePay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules, payInForce } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('OK');
  if (!file) throw new Error('Missing Oklahoma schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'OK',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});

function rate(template: string, county: string | null, today = '2026-12-20', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county === null ? 'state:OK' : 'census:fixture',
      jurisdiction_kind: county === null ? 'state' : 'county',
      special_district_function: null,
      unit_name: county ?? 'Oklahoma',
      population: null,
      office_type_id: 'trial-judge',
      template_key: template,
      title: 'Fixture',
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('Oklahoma district judge state base salary', () => {
  it('binds each regular judgeship to one rate at the jurisdiction of its court template', async () => {
    const { template: courts } = await fragmentTemplateForTest(
      join(dataDir(), 'templates', 'ok', 'courts.yaml'),
    );
    const multi = courts.statewide.filter((o) => o.office_type === 'trial-judge');
    const single = courts.government_types
      .flatMap((g) => g.offices)
      .filter((o) => o.key.startsWith('district-judge-district-'));
    expect([multi.length, single.length]).toEqual([50, 12]);
    for (const entry of [...multi, ...single]) {
      const county = entry.applies_to?.name_pattern?.slice(1, -1) ?? null;
      const result = rate(entry.key, county);
      expect(result.columns.pay_annual_cents, entry.key).toBe(16_770_300);
      expect(result.conflicts).toEqual([]);
      const proof = result.meta['pay_annual_cents'];
      expect(proof?.quote).toContain('($167,703.00)');
      expect(payForRules(16_770_300, proof?.source_url)).toBeNull();
      expect(rate(entry.key, county === null ? 'Rogers County' : null).columns.pay_kind).toBeNull();
    }
  });
  it('matches a separately grounded county associate base and never a regular or special rate', () => {
    const associate = 'associate-district-judge';
    const county = 'Osage County';
    const result = rate(associate, county);
    expect(result.columns).toMatchObject({
      pay_kind: 'salary',
      pay_annual_cents: 15_467_800,
      pay_period: 'year',
    });
    expect(result.conflicts).toEqual([]);
    const proof = result.meta['pay_annual_cents'];
    expect(proof?.quote).toContain('($154,678.00)');
    expect(proof?.rule_citation).toContain('§ 121.2');
    expect(payForRules(15_467_800, proof?.source_url)).toBeNull();
    const noMark = rows.map((row) =>
      row.key === 'associate-district-judge-county' ? { ...row, grounded: {} } : row,
    );
    expect(rate(associate, county, '2026-12-20', noMark).columns.pay_amount_cents).toBeNull();
    expect(rate(associate, county, '2026-06-30').columns.pay_annual_cents).toBeNull();
    expect(rate(associate, county, '2027-06-30').columns.pay_annual_cents).toBe(15_467_800);
    expect(rate(associate, county, '2027-07-01').columns.pay_annual_cents).toBeNull();
    expect(cachedPayInForce(proof, '2027-07-01', 15_467_800)).toBe(false);
  });

  it('excludes mismatched jurisdictions, special judges, and unmodeled seats', () => {
    for (const [key, county] of [
      ['associate-district-judge', null],
      ['associate-district-judge', 'Osage County Court'],
      ['associate-district-judge-1', 'Osage County'],
      ['special-district-judge', 'Osage County'],
      ['district-judge-district-10-office-1', 'Bryan County'],
      ['district-judge-district-7-office-9', 'Oklahoma County'],
      ['district-judge-district-14-office-2', null],
      ['district-judge-district-14-office-15', null],
      ['district-judge-district-27-office-1', null],
    ] as const)
      expect(rate(key, county).columns.pay_kind, key).toBeNull();
  });
  it('requires grounded text and limits both fresh and reused quotes to FY2027', () => {
    const judgeship = 'district-judge-district-1-office-1';
    expect(
      rate(
        judgeship,
        null,
        '2026-12-20',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const meta = rate(judgeship, null).meta['pay_annual_cents'];
    for (const [day, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate(judgeship, null, day).columns.pay_annual_cents).toBe(active ? 16_770_300 : null);
      expect(cachedPayInForce(meta, day, 16_770_300)).toBe(active);
    }
    expect(
      payInForce('https://oklegislature.gov/OK_Statutes/CompleteTitles/os20.pdf', '2027-07-01'),
    ).toBe(true);
  });
});
