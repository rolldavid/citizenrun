import { paySort } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay, OfficePayInput } from '../stages/expand/pay.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const checked_at = '2026-12-20T00:00:00.000Z';
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('OR');
  if (!file) throw new Error('Missing Oregon district limits');
  const mark = { grounded: true, reason: 'grounded', checked_at } as const;
  rows = file.entries.map((row) => ({
    ...row,
    state: 'OR',
    grounded: {
      ...(row.pay !== null ? { pay: mark } : {}),
      ...(row.pay_max !== null ? { pay_max: mark } : {}),
    },
  }));
});
function limit(
  office: Partial<DraftOfficeForPay>,
  statute = rows,
  template: OfficePayInput['template'] = [],
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_kind: 'special_district',
      jurisdiction_key: 'census:fixture',
      template_key: 'rural-fire-protection-district-directors',
      office_type_id: 'fire-district-board',
      unit_name: 'Fixture Rural Fire Protection District 1',
      special_district_function: '24 - LOCAL FIRE PROTECTION',
      population: null,
      title: 'Fixture',
      placeholder: false,
      ...office,
    },
    county: null,
    template,
    inputs: { register: [], statute },
    now: new Date(checked_at),
  });
}
describe('ORS 198.180 and 198.190 governing body service', () => {
  it.each([
    [
      'rural-fire-protection-district-directors',
      'fire-district-board',
      'Local Fire Protection',
      'Rural Fire Protection District',
      '14',
    ],
    [
      'domestic-water-supply-district-commissioners',
      'water-district-board',
      'Water Supply Utility',
      'Water Supply District',
      '2',
    ],
    ['sanitary-authority-board', 'water-district-board', 'Sewerage', 'Sanitary Authority', '12'],
    [
      'health-district-directors',
      'hospital-district-board',
      'Hospitals',
      'Hospital District',
      '10',
    ],
    [
      'transportation-district-board',
      'transit-board',
      'Public Mass Transit Utility',
      'Transportation District',
      '22',
    ],
  ])(
    'checks the jurisdiction and template for %s',
    (template_key, office_type_id, special_district_function, name, section) => {
      const { columns, meta, years } = limit({
        template_key,
        office_type_id,
        special_district_function,
        unit_name: 'Fixture ' + name,
      });
      expect(columns).toMatchObject({
        pay_kind: null,
        pay_amount_cents: null,
        pay_annual_cents: null,
        pay_max_cents: 5000,
        pay_max_period: 'day',
        pay_max_annual_cents: null,
      });
      expect(
        paySort(columns.pay_annual_cents, columns.pay_kind, columns.pay_max_annual_cents ?? null),
      ).toEqual({ cents: null, basis: null });
      expect(meta['pay_max_cents']?.quote).toContain(
        'not to exceed $50 for each day or portion thereof',
      );
      expect(meta['pay_max_cents']?.rule_citation).toContain('198.010(' + section + ')');
      expect(years).toEqual([]);
    },
  );
  it('refuses unsupported types and authorities, placeholders and failed proof', () => {
    for (const office of [
      { office_type_id: 'water-district-board' },
      { template_key: 'peoples-utility-district-directors' },
      { special_district_function: null },
      { special_district_function: '52 - LIBRARIES' },
      { unit_name: 'Fixture Fire District Authority' },
      { unit_name: 'Fixture Fire Company' },
      { jurisdiction_kind: 'city' },
      { placeholder: true },
    ] as const)
      expect(limit(office).columns.pay_max_cents).toBeNull();
    expect(
      limit(
        {},
        rows.map((row) => ({ ...row, grounded: {} })),
      ).columns.pay_max_cents,
    ).toBeNull();
  });
  it('does not guess a subsection when multiple rules yield the same limit', () => {
    const fire = rows.find((row) => row.key === 'rural-fire-protection-district-daily-limit');
    if (!fire?.pay_max) throw new Error('Missing rural fire limit');
    const other = {
      ...fire,
      key: 'another-limit',
      pay_max: { ...fire.pay_max, citation: 'Another subsection' },
    };
    const { meta } = limit({}, [fire, other]);
    expect(meta['pay_max_cents']?.source_url).toBe(fire.pay_max.source_url);
    expect(meta['pay_max_cents']?.rule_citation).toBeUndefined();
  });
  it('never converts a daily ceiling into a yearly comparison', () => {
    const { columns, conflicts } = limit({}, rows, [
      {
        kind: 'statute',
        value: { kind: 'salary', period: 'year', amount_cents: 90000 },
        source_url: 'https://example.test/annual',
        quote: 'Annual award',
        rule_citation: 'Fixture',
        checked_at,
      },
    ]);
    expect(columns.pay_annual_cents).toBe(90000);
    expect(columns.pay_max_annual_cents).toBeNull();
    expect(conflicts).toEqual([]);
  });
});

describe('Oregon statewide executive and judicial statutory schedules (ORS ch. 292)', () => {
  function evalState(template_key: string, office_type_id: string) {
    return officePay({
      office: {
        source_key: `or-fixture-${template_key}`,
        jurisdiction_kind: 'state',
        jurisdiction_key: 'state:OR',
        template_key,
        office_type_id,
        unit_name: 'Oregon',
        special_district_function: null,
        population: null,
        title: `Oregon ${template_key}`,
        placeholder: false,
      },
      county: null,
      template: [],
      inputs: { register: [], statute: rows },
      now: new Date(checked_at),
    });
  }

  it('applies ORS 292.311 statewide executives and ORS 292.406/411/416/426 judicial rates', () => {
    const cases = [
      ['governor', 'governor', 9_860_000, 'ORS 292.311(1)'],
      ['secretary-of-state', 'secretary-of-state', 7_700_000, 'ORS 292.311(2)'],
      ['state-treasurer', 'state-treasurer', 7_700_000, 'ORS 292.311(3)'],
      ['attorney-general', 'attorney-general', 8_220_000, 'ORS 292.311(4)'],
      ['labor-commissioner', 'labor-commissioner', 7_700_000, 'ORS 292.311(5)'],
      ['supreme-court-justice', 'state-appellate-judge', 22_059_600, 'ORS 292.411(2)(c)'],
      ['court-of-appeals-judge', 'state-appellate-judge', 21_633_600, 'ORS 292.406(2)(c)'],
      ['circuit-judge-1', 'trial-judge', 20_406_000, 'ORS 292.416(3)'],
      ['circuit-judge-27', 'trial-judge', 20_406_000, 'ORS 292.416(3)'],
      ['tax-court-judge', 'trial-judge', 20_953_200, 'ORS 292.426(3)'],
    ] as const;
    for (const [templateKey, officeType, expectedCents, citationPart] of cases) {
      const res = evalState(templateKey, officeType);
      expect(res.conflicts, templateKey).toEqual([]);
      expect(res.columns.pay_annual_cents, templateKey).toBe(expectedCents);
      expect(res.meta['pay_annual_cents']?.source_url).toBe(
        'https://www.oregonlegislature.gov/bills_laws/ors/ors292.html',
      );
      expect(res.meta['pay_annual_cents']?.rule_citation).toContain(citationPart);
    }
    expect(evalState('circuit-judge-28', 'trial-judge').columns.pay_annual_cents).toBeNull();
  });
});
