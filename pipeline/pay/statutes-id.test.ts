import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const checked = '2026-12-21T06:00:00.000Z';
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('ID');
  if (!file) throw new Error('Missing Idaho pay statutes');
  const proof = { grounded: true, reason: 'grounded', checked_at: checked } as const;
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'ID',
    grounded: entry.pay_max ? { pay_max: proof } : { pay: proof },
  }));
});

function rate(
  template: string,
  type: string,
  today = checked,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:ID',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Idaho',
      population: null,
      office_type_id: type,
      template_key: template,
      title: 'Fixture',
      placeholder: false,
      ...extra,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('Idaho district and appellate bases', () => {
  it('anchors both deductions to the Supreme Court rate and quotes the complete chain', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/id/courts.yaml'),
    );
    const supreme = 18_650_800;
    const appeals = supreme - 800_000;
    const district = appeals - 600_000;
    expect(template.statewide).toHaveLength(9);
    for (const office of template.statewide) {
      const amount =
        office.key === 'supreme-court-justice'
          ? supreme
          : office.key === 'court-of-appeals-judge'
            ? appeals
            : district;
      const { columns, meta } = rate(office.key, office.office_type);
      expect(columns, office.key).toMatchObject({
        pay_kind: 'salary',
        pay_amount_cents: amount,
        pay_annual_cents: amount,
        pay_period: 'year',
        pay_max_cents: null,
      });
      const source = meta['pay_annual_cents'];
      expect(source?.quote).toContain('$186,508');
      if (amount !== supreme) expect(source?.quote).toContain('$8,000');
      if (amount === district) expect(source?.quote).toContain('$6,000');
      expect(source?.checked_at).toBe(checked);
      expect(payForRules(amount, source?.source_url)).toBeNull();
    }
  });

  it.each([
    ['district-judge-1', 'trial-judge'],
    ['court-of-appeals-judge', 'state-appellate-judge'],
    ['supreme-court-justice', 'state-appellate-judge'],
  ])('requires proof and rechecks %s after FY 2027', (key, type) => {
    const last = '2027-06-30';
    const next = '2027-07-01';
    const { columns, meta } = rate(key, type, last);
    const proof = meta['pay_annual_cents'];
    expect(columns.pay_annual_cents).not.toBeNull();
    expect(cachedPayInForce(proof, last, columns.pay_annual_cents, type)).toBe(true);
    expect(cachedPayInForce(proof, next, columns.pay_annual_cents, type)).toBe(true);
    expect(rate(key, type, next).columns.pay_annual_cents).toBe(columns.pay_annual_cents);
    expect(rate(key, type, '2025-06-30').columns.pay_kind).toBeNull();
    expect(rate(key, type, last, { placeholder: true }).columns.pay_kind).toBeNull();
    expect(
      rate(key, type, last, { jurisdiction_kind: 'county', jurisdiction_key: 'census:fixture' })
        .columns.pay_kind,
    ).toBeNull();
    const unproved = rows.map((row) => ({ ...row, grounded: {} }));
    expect(rate(key, type, last, {}, unproved).columns.pay_kind).toBeNull();
  });

  it('excludes other courts and mismatched roles', () => {
    for (const name of [
      'district-judge-8',
      'magistrate-judge',
      'court-of-appeals-judge',
      'supreme-court-justice',
    ]) {
      expect(rate(name, 'trial-judge').columns.pay_kind).toBeNull();
    }
    expect(rate('district-judge-1', 'state-appellate-judge').columns.pay_kind).toBeNull();
  });
});

describe('Idaho water and sewer district director ceiling', () => {
  function meeting(extra: Partial<DraftOfficeForPay> = {}, statute = rows) {
    return rate(
      'water-sewer-district-directors',
      'water-district-board',
      checked,
      {
        jurisdiction_key: 'census:fixture',
        jurisdiction_kind: 'special_district',
        special_district_function: '98 - SEWERAGE AND WATER SUPPLY',
        unit_name: 'Fixture Water and Sewer District',
        title: 'Fixture Water and Sewer District Board of Directors',
        ...extra,
      },
      statute,
    );
  }
  it('keeps a monthly payment cycle distinct from the ceiling per meeting', () => {
    for (const [name, fn] of [
      ['Fixture Water and Sewer District', '98 - SEWERAGE AND WATER SUPPLY'],
      ['Fixture Water District', '91 - WATER SUPPLY UTILITY'],
      ['Fixture Sewer District', '80 - SEWERAGE'],
    ] as const) {
      const { columns, meta, years } = meeting({ unit_name: name, special_district_function: fn });
      expect(columns).toMatchObject({
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_annual_cents: null,
        pay_max_cents: 15_000,
        pay_max_period: 'meeting',
        pay_max_annual_cents: null,
      });
      expect(meta['pay_max_cents']).toMatchObject({
        rule_citation: expect.stringContaining('§ 42-3209'),
        quote: expect.stringContaining('($150) per meeting, payable monthly.'),
        checked_at: checked,
      });
      expect(meta['pay_amount_cents']).toBeUndefined();
      expect(years).toEqual([]);
    }
  });

  it('requires evidence and excludes other districts even with similar names', () => {
    expect(
      meeting(
        {},
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_max_cents,
    ).toBeNull();
    for (const extra of [
      { template_key: 'water-district-watermaster' },
      { office_type_id: 'special-district-other' },
      { placeholder: true },
      { jurisdiction_kind: 'county' },
      { special_district_function: null },
      { special_district_function: '89 - OTHER SINGLE FUNCTION DISTRICTS' },
      { unit_name: 'Fixture Irrigation and Water District' },
      { unit_name: 'Fixture Ground Water District' },
      { unit_name: 'Fixture Water Conservation District' },
      { unit_name: 'Fixture Water District Advisory Board' },
    ] as const)
      expect(meeting(extra).columns.pay_max_cents).toBeNull();
  });
});

describe('Idaho statewide constitutional executive salaries (Idaho Code § 59-501)', () => {
  it('applies the 2023-2027 statutory salaries to all seven constitutional executives and expires on January 4, 2027', () => {
    const executives = [
      ['governor', 'governor', 15_140_000],
      ['lieutenant-governor', 'statewide-executive-other', 5_299_000],
      ['secretary-of-state', 'secretary-of-state', 12_869_000],
      ['state-controller', 'state-treasurer', 12_869_000],
      ['state-treasurer', 'state-treasurer', 12_869_000],
      ['attorney-general', 'attorney-general', 14_673_000],
      ['superintendent-of-public-instruction', 'state-education-board', 12_869_000],
    ] as const;
    for (const [templateKey, officeType, expectedCents] of executives) {
      const active = rate(templateKey, officeType, '2027-01-02T12:00:00.000Z');
      expect(active.conflicts, templateKey).toEqual([]);
      expect(active.columns, templateKey).toMatchObject({
        pay_kind: 'salary',
        pay_amount_cents: expectedCents,
        pay_annual_cents: expectedCents,
        pay_period: 'year',
      });
      expect(active.meta['pay_annual_cents']?.source_url).toBe(
        'https://legislature.idaho.gov/statutesrules/idstat/Title59/T59CH5/SECT59-501/',
      );
      expect(rate(templateKey, officeType, '2027-01-04T12:00:00.000Z').columns.pay_kind).toBeNull();
    }
  });
});
