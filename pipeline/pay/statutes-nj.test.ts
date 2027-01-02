import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const CHECKED = '2026-12-29T06:00:00.000Z';
let rows: StatutePayRow[];

beforeAll(async () => {
  const file = await loadStatutePayFile('NJ');
  if (!file) throw new Error('Missing New Jersey statute pay file');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'NJ',
    grounded: {
      ...(entry.pay !== null
        ? { pay: { grounded: true, reason: 'grounded', checked_at: CHECKED } }
        : {}),
      ...(entry.pay_min !== null && entry.pay_min !== undefined
        ? { pay_min: { grounded: true, reason: 'grounded', checked_at: CHECKED } }
        : {}),
    },
  }));
});

function evalCounty(
  templateKey: string,
  officeTypeId: string,
  extra: Partial<DraftOfficeForPay> = {},
) {
  return officePay({
    office: {
      source_key: `nj-fixture-${templateKey}`,
      jurisdiction_key: 'census:109037',
      jurisdiction_kind: 'county',
      special_district_function: null,
      unit_name: 'Essex County',
      population: 850_000,
      office_type_id: officeTypeId,
      template_key: templateKey,
      title: `Essex County ${templateKey}`,
      placeholder: false,
      ...extra,
    },
    template: [],
    county: null,
    inputs: { register: [], statute: rows },
    now: new Date(CHECKED),
  });
}

describe('New Jersey county constitutional officer statutory minimum pay', () => {
  it('applies the 2026 statutory floor to clerks, sheriffs, surrogates, and registrars of deeds without filling actual pay', () => {
    expect(rows.length).toBeGreaterThanOrEqual(11);
    const constitutionalOfficers: readonly [string, string][] = [
      ['county-clerk', 'county-clerk'],
      ['county-sheriff', 'sheriff'],
      ['county-surrogate', 'county-row-other'],
      ['county-registrar-of-deeds-essex', 'county-row-other'],
      ['county-registrar-of-deeds-hudson', 'county-row-other'],
      ['county-registrar-of-deeds-passaic', 'county-row-other'],
    ];
    for (const [templateKey, officeTypeId] of constitutionalOfficers) {
      const { columns, meta, conflicts } = evalCounty(templateKey, officeTypeId);
      expect(conflicts, templateKey).toEqual([]);
      expect(columns, templateKey).toMatchObject({
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_annual_cents: null,
        pay_max_cents: null,
        pay_min_cents: 13_806_964,
        pay_min_period: 'year',
        pay_min_annual_cents: 13_806_964,
      });
      expect(meta['pay_min_cents']?.source_url).toBe(
        'https://nj.gov/dca/dlgs/lfns/2026/2026-20.pdf',
      );
    }
  });

  it('does not apply to county commissioners, county executives, placeholders, or other states', () => {
    for (const [templateKey, officeTypeId, extra] of [
      ['county-commission-essex', 'county-commission', {}],
      ['county-executive-essex', 'county-executive', {}],
      ['county-clerk', 'county-clerk', { placeholder: true }],
      ['county-clerk', 'county-clerk', { jurisdiction_kind: 'city' as const }],
    ] as const) {
      const { columns } = evalCounty(templateKey, officeTypeId, extra);
      expect(columns.pay_min_cents ?? null, templateKey).toBeNull();
      expect(columns.pay_annual_cents, templateKey).toBeNull();
    }
  });

  it('applies P.L. 2023, c.349 statutory salaries to NJ Governor ($210,000), State Senators ($82,000), and Assembly Members ($82,000)', () => {
    for (const [templateKey, officeTypeId, expectedAnnual] of [
      ['governor', 'governor', 21_000_000],
      ['state-senate', 'state-senate', 8_200_000],
      ['state-house', 'state-house', 8_200_000],
    ] as const) {
      const { columns, meta, conflicts } = officePay({
        office: {
          source_key: `nj-fixture-${templateKey}`,
          jurisdiction_key: 'state:NJ',
          jurisdiction_kind: 'state',
          special_district_function: null,
          unit_name: 'New Jersey',
          population: 9_200_000,
          office_type_id: officeTypeId,
          template_key: templateKey,
          title: `New Jersey ${templateKey}`,
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: [], statute: rows },
        now: new Date(CHECKED),
      });
      expect(conflicts, templateKey).toEqual([]);
      expect(columns.pay_annual_cents, templateKey).toBe(expectedAnnual);
      expect(meta['pay_amount_cents']?.source_url).toBe(
        'https://pub.njleg.state.nj.us/Bills/2022/PL23/349_.HTM',
      );
    }
  });
});
