import { beforeAll, describe, expect, it } from 'vitest';
import type { OfficePayInput } from '../stages/expand/pay.ts';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('MO');
  if (!file) throw new Error('missing Missouri schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'MO',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-01T00:00:00.000Z' },
      pay_max: { grounded: true, reason: 'grounded', checked_at: '2026-12-01T00:00:00.000Z' },
    },
  }));
});

function rate(
  template: string,
  type: string,
  county: string | null,
  today = '2026-12-01',
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county === null ? 'state:MO' : 'census:fixture',
      jurisdiction_kind: county === null ? 'state' : 'county',
      special_district_function: null,
      unit_name: county ?? 'Missouri',
      population: null,
      office_type_id: type,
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

describe('Missouri Register, FY27 Appendix D', () => {
  it('distinguishes each regular judicial office and the three named elected clerk rates', () => {
    // RSMo 478.625.1 establishes all four judges. The seat suffix is an election year.
    for (const [template, type, county, cents] of [
      ['supreme-court-judge', 'state-appellate-judge', null, 21_155_400],
      ['court-of-appeals-eastern-district-judge', 'state-appellate-judge', null, 19_337_700],
      ['circuit-1-judge', 'trial-judge', null, 18_242_700],
      ['circuit-13-judge-division-13', 'trial-judge', null, 18_242_700],
      ['circuit-19-judge-seat-2030', 'trial-judge', null, 18_242_700],
      ['circuit-31-judge-retention', 'trial-judge', null, 18_242_700],
      ['associate-circuit-judge-st-louis-city', 'trial-judge', null, 16_783_300],
      ['associate-circuit-judge-1', 'trial-judge', 'Jasper County', 16_783_300],
      [
        'associate-circuit-judge-st-charles-treatment-court',
        'trial-judge',
        'St. Charles County',
        16_783_300,
      ],
      ['circuit-clerk', 'county-row-other', 'Jasper County', 9_467_400],
      ['circuit-clerk', 'county-row-other', 'Cape Girardeau County', 9_467_400],
      ['circuit-clerk', 'county-row-other', 'Randolph County', 7_706_700],
    ] as const) {
      const result = rate(template, type, county);
      expect(result.columns.pay_annual_cents, template).toBe(cents);
      expect(result.meta['pay_annual_cents']?.source_url).toBe(
        'https://www.sos.mo.gov/CMSImages/AdRules/moreg/2026/v51n23Dec1/v51n23.pdf',
      );
      expect(result.conflicts).toEqual([]);
    }
  });
  it('avoids inferring county classes, unrelated clerks and other judges', () => {
    for (const [template, type, county] of [
      ['supreme-court-chief-justice', 'state-appellate-judge', null],
      ['circuit-19-judge-seat-2040', 'trial-judge', null],
      ['circuit-1-judge', 'trial-judge', 'Jasper County'],
      ['municipal-judge', 'trial-judge', 'Jasper County'],
      ['associate-circuit-judge-1', 'trial-judge', null],
      ['county-clerk', 'county-row-other', 'Randolph County'],
      ['circuit-clerk', 'county-row-other', 'Cole County'],
      ['circuit-clerk', 'county-row-other', 'Jackson County'],
    ] as const)
      expect(rate(template, type, county).columns.pay_annual_cents, template).toBeNull();
  });
  it('requires grounded evidence and expires live and cached pay together', () => {
    const args = ['circuit-1-judge', 'trial-judge', null] as const;
    expect(
      rate(
        ...args,
        '2026-12-01',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_annual_cents,
    ).toBeNull();
    const proof = rate(...args).meta['pay_annual_cents'];
    for (const [today, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate(...args, today).columns.pay_annual_cents, today).toBe(active ? 18_242_700 : null);
      expect(cachedPayInForce(proof, today, 18_242_700), today).toBe(active);
    }
  });
});

describe('RSMo 162.013 ordinary school board service', () => {
  const draft: OfficePayInput['office'] = {
    source_key: 'fixture',
    jurisdiction_key: 'census:123456',
    jurisdiction_kind: 'school_district',
    special_district_function: null,
    unit_name: 'Fixture School District',
    population: null,
    office_type_id: 'school-board',
    template_key: 'board-of-education',
    title: 'Fixture School District Board of Education',
    placeholder: false,
  };
  function board(
    office: Partial<OfficePayInput['office']> = {},
    extra: Partial<OfficePayInput> = {},
  ) {
    return officePay({
      office: { ...draft, ...office },
      template: [],
      county: null,
      inputs: { statute: rows, register: [] },
      now: new Date('2026-12-20'),
      ...extra,
    });
  }
  it('requires the ordinary elected member role and a grounded rule, with no inference about benefits', () => {
    for (const [template, suffix] of [
      ['board-of-education', ''],
      ['board-of-education-st-charles-county', ''],
      ['board-of-education-independence', ''],
      ['board-of-education-kansas-city-at-large', ' (At Large)'],
      ['board-of-education-kansas-city-subdistrict', ' Subdistrict 5'],
    ] as const) {
      const out = board({ template_key: template, title: draft.title + suffix });
      expect(out.columns).toMatchObject({
        pay_kind: 'none',
        pay_period: 'year',
        pay_amount_cents: 0,
        pay_annual_cents: 0,
        benefits: null,
      });
      expect(out.meta['pay_amount_cents']?.rule_citation).toContain(
        'ordinary board membership only',
      );
    }
    for (const office of [
      { title: draft.title + ' Treasurer' },
      { title: 'Secretary of the ' + draft.title },
      { template_key: 'board-of-education-st-louis-city' },
      { template_key: 'special-board-of-education' },
      { template_key: 'board-of-trustees' },
      { jurisdiction_kind: 'special_district' },
      { office_type_id: 'school-superintendent' },
      { placeholder: true },
    ])
      expect(board(office).columns.pay_amount_cents).toBeNull();
    expect(
      board(
        {},
        { inputs: { register: [], statute: rows.map((row) => ({ ...row, grounded: {} })) } },
      ).columns.pay_amount_cents,
    ).toBeNull();
    expect(board({}, { now: new Date('1977-08-27') }).columns.pay_amount_cents).toBeNull();
  });
  it('defers to specific positive rates even when membership alone is unpaid', () => {
    const pay = { kind: 'per_meeting', amount_cents: 6500, period: 'meeting' } as const;
    const source_url = 'https://example.test/mo/board';
    const checked_at = '2026-12-18T00:00:00.000Z';
    const quote = 'Fixture Board $65 per meeting';
    const fromTemplate = board(
      {},
      {
        template: [
          {
            kind: 'page',
            value: pay,
            source_url,
            quote,
            checked_at,
            rule_citation: 'Fixture rate',
          },
        ],
      },
    );
    const fromRegister = board(
      {},
      {
        inputs: {
          statute: rows,
          register: [
            {
              register: 'fixture',
              year: 2026,
              jurisdiction_key: draft.jurisdiction_key,
              office_type_id: draft.office_type_id,
              position: 'Member',
              title_contains: null,
              rows_reported: 1,
              pay,
              benefits: null,
              source_url,
              quote,
              checked_at,
            },
          ],
        },
      },
    );
    for (const result of [fromTemplate, fromRegister]) {
      expect(result.columns).toMatchObject({
        pay_kind: 'per_meeting',
        pay_period: 'meeting',
        pay_amount_cents: 6500,
        pay_annual_cents: null,
      });
      expect(result.meta['pay_amount_cents']?.source_url).toBe(source_url);
    }
  });
});

describe('Missouri special district meeting attendance caps', () => {
  it('assigns RSMo 247.060.5 and 190.055.4 pay_max without asserting actual pay', () => {
    const water = officePay({
      office: {
        source_key: 'fixture-water',
        jurisdiction_key: 'census:299999',
        jurisdiction_kind: 'special_district',
        special_district_function: '91 - WATER SUPPLY UTILITY',
        unit_name: 'Public Water Supply District No. 1',
        population: null,
        office_type_id: 'water-district-board',
        template_key: 'public-water-supply-district-directors',
        title: 'Public Water Supply District No. 1 Board of Directors',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute: rows },
      now: new Date('2026-12-20'),
    });
    expect(water.columns).toMatchObject({
      pay_amount_cents: null,
      pay_max_cents: 10000,
      pay_max_period: 'meeting',
      pay_max_annual_cents: null,
    });
    expect(water.meta['pay_max_cents']?.rule_citation).toBe('RSMo 247.060.5');

    const ambulance = officePay({
      office: {
        source_key: 'fixture-amb',
        jurisdiction_key: 'census:299998',
        jurisdiction_kind: 'special_district',
        special_district_function: '32 - HEALTH',
        unit_name: 'Fixture Ambulance District',
        population: null,
        office_type_id: 'special-district-other',
        template_key: 'ambulance-district-directors',
        title: 'Fixture Ambulance District Board of Directors',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute: rows },
      now: new Date('2026-12-20'),
    });
    expect(ambulance.columns).toMatchObject({
      pay_amount_cents: null,
      pay_max_cents: 10000,
      pay_max_period: 'meeting',
      pay_max_annual_cents: null,
    });
    expect(ambulance.meta['pay_max_cents']?.rule_citation).toBe('RSMo 190.055.4');
  });
});
