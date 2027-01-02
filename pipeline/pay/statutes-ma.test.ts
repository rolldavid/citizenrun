import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const checked = '2026-12-21T06:00:00.000Z';
const mark = { grounded: true, reason: 'grounded', checked_at: checked } as const;
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('MA');
  if (!file) throw Error('Missing Massachusetts statutes');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'MA',
    grounded: {
      ...(entry.pay !== null ? { pay: mark } : {}),
      ...(entry.pay_max !== null ? { pay_max: mark } : {}),
      ...(entry.pay_min !== null && entry.pay_min !== undefined ? { pay_min: mark } : {}),
      ...(entry.full_time !== null ? { full_time: mark } : {}),
    },
  }));
});

function applySalary(
  template: string,
  type: string,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:MA',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Massachusetts',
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
    now: new Date(checked),
  });
}

describe('Massachusetts county offices attached to state districts', () => {
  it('matches the 14 distinct sheriff counties and 11 prosecution districts on the actual template', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/ma/counties.yaml'),
    );
    const sheriffs = new Set<string>();
    const attorneys = new Set<string>();
    for (const office of template.statewide) {
      const result = applySalary(office.key, office.office_type);
      const district = office.district?.county_union;
      if (office.office_type === 'sheriff') {
        const counties = template.county_sets.find((set) => set.id === district)?.counties;
        expect(counties).toHaveLength(1);
        const geoid = countyCode(counties?.[0]);
        const cents = geoid === '25007' ? 15_052_700 : geoid === '25019' ? 12_084_600 : 19_100_000;
        expect(result.columns.pay_annual_cents, office.key).toBe(cents);
        expect(result.columns.full_time).toBeNull();
        expect(result.meta['pay_annual_cents']?.source_url).toBe(
          'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVI/Chapter37/Section17',
        );
        sheriffs.add(geoid);
      } else if (office.office_type === 'district-attorney') {
        expect(district).toBe(office.key.replace('district-attorney-', 'ma-da-'));
        expect(result.columns.pay_annual_cents).toBe(22_344_200);
        expect(result.columns.full_time).toBe(true);
        expect(result.columns.hours_per_week).toBeNull();
        expect(result.meta['full_time']?.checked_at).toBe(checked);
        attorneys.add(office.key);
      } else {
        expect(result.columns.pay_kind, office.key).toBeNull();
      }
    }
    expect(sheriffs.size).toBe(14);
    expect(attorneys.size).toBe(11);
  });

  it('never assigns the State schedule to a county fallback, different role, placeholder or different state', () => {
    const template = 'barnstable-sheriff';
    for (const office of [
      { jurisdiction_kind: 'county' },
      { jurisdiction_key: 'state:CT' },
      { placeholder: true },
    ]) {
      expect(applySalary(template, 'sheriff', office).columns.pay_kind).toBeNull();
    }
    expect(applySalary('sheriff', 'sheriff').columns.pay_kind).toBeNull();
    expect(applySalary(template, 'district-attorney').columns.pay_kind).toBeNull();
    expect(applySalary('district-attorney-new', 'district-attorney').columns.pay_kind).toBeNull();
  });

  it('checks salary and full-time evidence separately', () => {
    const apply = (grounded: StatutePayRow['grounded']) =>
      applySalary(
        'district-attorney-suffolk',
        'district-attorney',
        {},
        rows.map((row) => ({ ...row, grounded })),
      ).columns;
    expect(apply({})).toMatchObject({ pay_annual_cents: null, full_time: null });
    expect(apply({ full_time: mark })).toMatchObject({ pay_annual_cents: null, full_time: true });
    expect(apply({ pay: mark })).toMatchObject({ pay_annual_cents: 22_344_200, full_time: null });
  });

  it('applies M.G.L. statutory base salary floors to the five constitutional executives without fabricating adjusted pay', () => {
    const executives = [
      ['governor', 'governor', 18_500_000, 'Chapter6/Section1'],
      ['lieutenant-governor', 'statewide-executive-other', 16_500_000, 'Chapter6/Section2'],
      ['treasurer-and-receiver-general', 'state-treasurer', 17_500_000, 'Chapter10/Section1'],
      ['state-auditor', 'statewide-executive-other', 16_500_000, 'Chapter11/Section1'],
      ['attorney-general', 'attorney-general', 17_500_000, 'Chapter12/Section1'],
    ] as const;
    for (const [templateKey, officeType, expectedFloor, section] of executives) {
      const res = applySalary(templateKey, officeType);
      expect(res.conflicts, templateKey).toEqual([]);
      expect(res.columns, templateKey).toMatchObject({
        pay_kind: null,
        pay_annual_cents: null,
        pay_min_cents: expectedFloor,
        pay_min_period: 'year',
        pay_min_annual_cents: expectedFloor,
      });
      expect(res.meta['pay_min_cents']?.source_url).toBe(
        `https://malegislature.gov/Laws/GeneralLaws/PartI/TitleII/${section}`,
      );
    }
  });
});

function countyCode(geoid: string | undefined): string {
  if (!geoid || !/^25\d{3}$/.test(geoid)) throw Error('Expected an individual MA county');
  return geoid;
}
