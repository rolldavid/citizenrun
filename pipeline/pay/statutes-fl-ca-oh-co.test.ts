// The statute pay files of Florida, California, Ohio and Colorado (PIPE-pay, D-942): each parses,
// each entry holds the office types, amounts and periods its statute states, and each applies only to
// the units its statute names.
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay, statuteApplies } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { StatutePayRowSchema } from './schema.ts';
import { ohioJudicialSalary } from './ohio-judicial.ts';
import {
  CO_COUNTIES,
  CO_PREVIOUS_COUNTIES,
  cachedPayInForce,
  payForRules,
} from './appropriations.ts';
import { loadStatutePayFiles } from './data-files.ts';
import type { StatutePayEntry, StatutePayFile } from './data-files.ts';

let files: Map<string, StatutePayFile>;

beforeAll(async () => {
  files = await loadStatutePayFiles();
});

function file(state: string): StatutePayFile {
  const found = files.get(state);
  if (found === undefined) throw new Error(`no statute pay file for ${state}`);
  return found;
}

function entry(state: string, key: string): StatutePayEntry {
  const found = file(state).entries.find((e) => e.key === key);
  if (found === undefined) throw new Error(`no entry ${key} in ${state}`);
  return found;
}

function office(extra: Partial<DraftOfficeForPay>): DraftOfficeForPay {
  return {
    source_key: 'fixture-office',
    jurisdiction_key: 'census:000000',
    jurisdiction_kind: 'county',
    special_district_function: null,
    unit_name: 'Fixture County',
    population: null,
    office_type_id: 'county-commission',
    title: 'Fixture County Commission',
    placeholder: false,
    ...extra,
  };
}

type Max = { amount_cents: number; period: string; annual_cap_cents: number | null };

/** Every pay maximum written, as the statute states it. */
const MAXIMUMS: readonly [string, string, readonly string[], Max][] = [
  [
    'CO',
    'co-special-district-directors',
    ['fire-district-board', 'water-district-board', 'hospital-district-board'],
    { amount_cents: 10_000, period: 'meeting', annual_cap_cents: 240_000 },
  ],
  [
    'CO',
    'co-special-district-directors-other',
    ['special-district-other'],
    { amount_cents: 10_000, period: 'meeting', annual_cap_cents: 240_000 },
  ],
  [
    'FL',
    'fl-fire-control-district-maximum',
    ['fire-district-board'],
    { amount_cents: 50_000, period: 'month', annual_cap_cents: null },
  ],
  [
    'FL',
    'fl-community-development-district-maximum',
    ['special-district-other'],
    { amount_cents: 20_000, period: 'meeting', annual_cap_cents: 480_000 },
  ],
  [
    'FL',
    'fl-mosquito-control-district-maximum',
    ['special-district-other'],
    { amount_cents: 480_000, period: 'year', annual_cap_cents: 480_000 },
  ],
  [
    'FL',
    'fl-water-control-district-maximum',
    ['water-district-board'],
    { amount_cents: 5_000, period: 'day', annual_cap_cents: null },
  ],
  [
    'OH',
    'oh-board-of-education-maximum',
    ['school-board'],
    { amount_cents: 12_500, period: 'meeting', annual_cap_cents: 500_000 },
  ],
  [
    'OH',
    'oh-educational-service-center-maximum',
    ['school-board'],
    { amount_cents: 12_500, period: 'day', annual_cap_cents: 500_000 },
  ],
];

/** Every office a statute leaves unpaid. */
const UNPAID: readonly [string, string, readonly string[]][] = [
  ['FL', 'fl-soil-water-supervisor-unpaid', ['soil-water-conservation-board']],
  ['OH', 'oh-soil-water-supervisor-unpaid', ['soil-water-conservation-board']],
];

/** Florida's Elected Officers' Class: retirement cited, health not, so benefits stay unwritten (D-942). */
const RETIREMENT: readonly [string, readonly string[]][] = [
  [
    'fl-county-officers-retirement',
    [
      'county-commission',
      'sheriff',
      'county-clerk',
      'county-treasurer',
      'county-assessor',
      'county-row-other',
    ],
  ],
  ['fl-school-officers-retirement', ['school-board', 'school-superintendent']],
];

/**
 * Colorado county salaries for terms starting in 2026 and 2027, by category: commissioners,
 * treasurers, assessors and clerks; sheriffs; and the counties the table names in the category
 * (home rule counties, which set their own pay, left out).
 */
const COLORADO: readonly [string, number, number, readonly string[]][] = [
  [
    'i-a',
    158_669,
    201_926,
    [
      'Adams',
      'Arapahoe',
      'Boulder',
      'Douglas',
      'Eagle',
      'El Paso',
      'Jefferson',
      'Larimer',
      'Pueblo',
      'Routt',
      'Summit',
    ],
  ],
  ['i-d', 122_053, 155_327, ['Mesa']],
  ['ii-a', 131_770, 159_396, ['Garfield', 'Grand', 'La Plata']],
  ['ii-b', 121_634, 147_135, ['Fremont']],
  [
    'iii-a',
    106_325,
    138_131,
    [
      'Archuleta',
      'Chaffee',
      'Clear Creek',
      'Delta',
      'Elbert',
      'Gunnison',
      'Moffat',
      'Montezuma',
      'Montrose',
      'Morgan',
      'Ouray',
      'Park',
      'Rio Blanco',
      'San Miguel',
      'Teller',
    ],
  ],
  ['iii-b', 98_146, 127_506, ['Alamosa', 'Gilpin', 'Logan']],
  ['iii-c', 89_967, 116_880, ['Las Animas', 'Rio Grande', 'Otero']],
  ['iv-a', 90_330, 121_046, ['Custer', 'Lake', 'Prowers']],
  ['iv-b', 83_382, 111_735, ['Kit Carson', 'Washington']],
  ['iv-c', 76_433, 102_424, ['Huerfano', 'Yuma']],
  [
    'v-a',
    79_607,
    89_240,
    [
      'Baca',
      'Conejos',
      'Costilla',
      'Hinsdale',
      'Lincoln',
      'Mineral',
      'Phillips',
      'Saguache',
      'San Juan',
    ],
  ],
  ['v-b', 73_483, 82_375, ['Crowley']],
  ['v-c', 67_360, 75_511, ['Bent', 'Cheyenne']],
  ['v-d', 61_236, 68_646, ['Dolores']],
  ['vi-c', 61_054, 71_512, ['Jackson', 'Sedgwick']],
  ['vi-d', 55_504, 65_011, ['Kiowa']],
];

describe('the statute pay files of FL, CA, OH and CO', () => {
  it('each file parses with its state and the entry count the record lists', () => {
    expect(file('FL').entries).toHaveLength(12);
    expect(file('OH').entries).toHaveLength(15);
    expect(file('CO').entries).toHaveLength(38);
    // The five Superior Court scopes documented in the Legislative Analyst's schedule.
    expect(
      file('CA')
        .entries.filter((row) => row.key.startsWith('superior-court-'))
        .map((row) => row.key),
    ).toEqual([
      'superior-court-san-francisco',
      'superior-court-a-k',
      'superior-court-l-r',
      'superior-court-sacramento-santa-cruz',
      'superior-court-shasta-yuba',
    ]);
  });

  it.each([
    ['state-attorney', 'district-attorney', 'State Attorneys'],
    ['public-defender', 'county-row-other', 'Public Defenders'],
  ] as const)(
    'limits Florida %s pay to its 20 circuits and the published fiscal year',
    (key, type, label) => {
      const item = entry('FL', 'fl-' + key);
      const schedule = StatutePayRowSchema.parse({
        ...item,
        state: 'FL',
        grounded: {
          pay: { grounded: true, checked_at: '2026-12-20T00:00:00.000Z', reason: 'grounded' },
        },
      });
      const office: DraftOfficeForPay = {
        source_key: 'fixture',
        jurisdiction_key: 'state:FL',
        jurisdiction_kind: 'state',
        template_key: key + '-circuit-1',
        special_district_function: null,
        unit_name: 'Florida',
        population: null,
        office_type_id: type,
        title: label,
        placeholder: false,
      };
      const rate = (draft: DraftOfficeForPay, date = '2026-12-20', row = schedule) =>
        officePay({
          office: draft,
          template: [],
          county: null,
          inputs: { register: [], statute: [row] },
          now: new Date(date),
        });
      for (let circuit = 1; circuit <= 20; circuit++) {
        const joined = rate({ ...office, template_key: key + '-circuit-' + String(circuit) });
        expect(joined.columns.pay_annual_cents).toBe(22_331_800);
        const proof = joined.meta['pay_annual_cents'];
        expect(proof?.quote).toContain(label);
        expect(cachedPayInForce(proof, '2027-07-01', 22_331_800)).toBe(false);
        expect(payForRules(22_331_800, proof?.source_url)).toBeNull();
      }
      expect(rate(office, '2026-07-01').columns.pay_annual_cents).toBe(22_331_800);
      expect(rate(office, '2027-06-30').columns.pay_annual_cents).toBe(22_331_800);
      expect(rate(office, '2026-06-30').columns.pay_annual_cents).toBeNull();
      expect(rate(office, '2027-07-01').columns.pay_annual_cents).toBeNull();
      expect(
        rate(office, '2026-12-20', { ...schedule, grounded: {} }).columns.pay_annual_cents,
      ).toBeNull();
      for (const other of [
        { ...office, template_key: key + '-circuit-21' },
        { ...office, template_key: key + '-circuit-1-extra' },
        { ...office, template_key: 'clerk' },
        { ...office, office_type_id: 'trial-judge' },
        { ...office, jurisdiction_key: 'state:GA' },
        { ...office, jurisdiction_kind: 'county' },
        { ...office, placeholder: true },
      ])
        expect(rate(other).columns.pay_annual_cents).toBeNull();
    },
  );

  it.each([
    ['oh-chief-justice', 'chief-justice-of-the-supreme-court', [213754, 224442, 235664, 247447]],
    ['oh-justice', 'justice-of-the-supreme-court', [200647, 210679, 221213, 232274]],
    ['oh-appeals', 'twelfth-district-court-of-appeals-judge', [187013, 196364, 206182, 216491]],
    ['oh-common-pleas', 'common-pleas-judge-1a', [171982, 180581, 189610, 199091]],
    ['oh-common-pleas', 'probate-judge', [171982, 180581, 189610, 199091]],
    ['oh-municipal-county-first', 'municipal-court-judge-clark', [161729, 169815, 178306, 187221]],
    ['oh-county-court', 'county-court-judge-a', [93099, 97754, 102642, 107774]],
  ] as const)('uses the published Ohio chart column for %s on %s', (key, template, amounts) => {
    const item = entry('OH', key);
    const state = item.applies_to.jurisdiction_kind === 'state';
    const office = {
      source_key: 'fixture',
      jurisdiction_key: state ? 'state:OH' : 'census:000001',
      jurisdiction_kind: state ? 'state' : 'county',
      template_key: template,
      special_district_function: null,
      unit_name: 'Fixture',
      population: null,
      office_type_id: state ? 'state-appellate-judge' : 'trial-judge',
      title: 'Judge',
      placeholder: false,
    };
    for (const [index, dollars] of amounts.entries()) {
      const year = 2026 + index;
      const date = String(year) + '-01-01';
      const now = new Date(date);
      const schedule = StatutePayRowSchema.parse({
        ...item,
        state: 'OH',
        grounded: { pay: { grounded: true, checked_at: now.toISOString(), reason: 'grounded' } },
      });
      const joined = officePay({
        office,
        template: [],
        county: null,
        inputs: { register: [], statute: [schedule] },
        now,
      });
      const annual = joined.columns.pay_annual_cents;
      const source = joined.meta['pay_annual_cents'];
      expect(annual).toBe(dollars * 100);
      expect(source?.rule_citation).toContain(String(year));
      expect(cachedPayInForce(source, date, annual)).toBe(true);
      expect(cachedPayInForce(source, String(year + 1) + '-01-01', annual)).toBe(false);
      expect(payForRules(annual, source?.source_url)).toBeNull();
    }
  });

  it('keeps the part-time courts in R.C. 1901.08 out of the full-time rate', () => {
    const rules = file('OH').entries.filter((e) => e.pay?.kind === 'salary');
    const matches = (kind: string, template: string, name: string) =>
      rules.filter((rule) =>
        statuteApplies(rule.applies_to, {
          source_key: 'fixture',
          jurisdiction_key: 'fixture',
          jurisdiction_kind: kind,
          template_key: template,
          special_district_function: null,
          unit_name: name,
          population: null,
          office_type_id: 'trial-judge',
          title: 'Judge',
          placeholder: false,
        }),
      );
    expect(matches('county', 'county-municipal-court-judge-b', 'Hardin County')).toHaveLength(0);
    expect(matches('county', 'county-municipal-court-judge-b', 'Jackson County')).toHaveLength(1);
    expect(matches('county', 'municipal-court-judge-franklin', 'Franklin County')).toHaveLength(1);
    expect(matches('city', 'municipal-court-judge-oakwood', 'Oakwood city')).toHaveLength(0);
    expect(matches('city', 'municipal-court-judge-dayton', 'Dayton city')).toHaveLength(1);
    for (const location of ['franklin', 'huron', 'lawrence-county']) {
      expect(matches('state', location + '-municipal-court-judge', 'Ohio')).toHaveLength(0);
    }
    expect(matches('state', 'ironton-municipal-court-judge', 'Ohio')).toHaveLength(1);
  });

  it('excludes unrelated judges, mismatched headings and dates beyond the published columns', () => {
    const office: DraftOfficeForPay = {
      source_key: 'fixture',
      jurisdiction_key: 'census:000001',
      jurisdiction_kind: 'county',
      template_key: 'municipal-court-judge-dayton',
      special_district_function: null,
      unit_name: 'Fixture',
      population: null,
      office_type_id: 'trial-judge',
      title: 'Judge',
      placeholder: false,
    };
    for (const rule of file('OH').entries.filter((e) => e.pay?.kind === 'salary')) {
      expect(statuteApplies(rule.applies_to, office)).toBe(false);
    }
    const quote = entry('OH', 'oh-justice').pay?.quote ?? '';
    expect(ohioJudicialSalary(quote, '2027-01-01', 'oh-chief-justice')).toBeNull();
    expect(
      ohioJudicialSalary(quote.replace('2026 | 2027', '2027 | 2026'), '2027-01-01'),
    ).toBeNull();
    expect(ohioJudicialSalary(quote.replace('$210,679', ''), '2027-01-01')).toBeNull();
    expect(ohioJudicialSalary(quote, '2030-01-01')).toBeNull();
  });

  it.each(MAXIMUMS)('%s %s is a maximum and never pay', (state, key, types, max) => {
    const e = entry(state, key);
    expect(e.office_types).toEqual(types);
    expect(e.pay).toBeNull();
    expect(e.pay_max).toMatchObject(max);
    expect(e.benefits).toBeNull();
  });

  it.each(UNPAID)('%s %s states the office is unpaid', (state, key, types) => {
    const e = entry(state, key);
    expect(e.office_types).toEqual(types);
    expect(e.pay).toMatchObject({ kind: 'none', amount_cents: 0, period: 'year' });
    expect(e.pay_max).toBeNull();
  });

  it.each(RETIREMENT)('%s cites retirement only, so it never writes benefits', (key, types) => {
    const e = entry('FL', key);
    expect(e.office_types).toEqual(types);
    expect(e.benefits?.retirement?.value).toBe(true);
    expect(e.benefits?.health).toBeNull();
    expect(e.pay).toBeNull();
    expect(e.pay_max).toBeNull();
  });

  it.each(COLORADO)(
    'Colorado category %s pays its county officers and sheriff the table salary',
    (slug, officers, sheriff, counties) => {
      const shared = entry('CO', `co-county-officers-${slug}`);
      const sheriffs = entry('CO', `co-sheriff-${slug}`);
      expect(shared.office_types).toEqual([
        'county-commission',
        'county-treasurer',
        'county-assessor',
        'county-clerk',
      ]);
      expect(sheriffs.office_types).toEqual(['sheriff']);
      expect(shared.pay).toMatchObject({
        kind: 'salary',
        amount_cents: officers * 100,
        period: 'year',
      });
      expect(sheriffs.pay).toMatchObject({
        kind: 'salary',
        amount_cents: sheriff * 100,
        period: 'year',
      });
      expect(shared.pay?.source_url).toBe(CO_COUNTIES);
      expect(sheriffs.pay?.source_url).toBe(CO_COUNTIES);
      expect(shared.pay_max).toBeNull();
      expect(sheriffs.pay_max).toBeNull();
      for (const name of counties) {
        const unit = office({ template_key: 'county-commission', unit_name: `${name} County` });
        expect(statuteApplies(shared.applies_to, unit)).toBe(true);
        expect(statuteApplies(sheriffs.applies_to, { ...unit, template_key: 'sheriff' })).toBe(
          true,
        );
        expect(statuteApplies(sheriffs.applies_to, unit)).toBe(false);
      }
    },
  );

  it('uses the enacted FY 2026-27 Colorado judicial column for the exact full-time courts', () => {
    const statute = file('CO')
      .entries.filter((e) => e.key.startsWith('co-judicial-'))
      .map((entry) =>
        StatutePayRowSchema.parse({
          ...entry,
          state: 'CO',
          grounded: {
            pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
          },
        }),
      );
    const rate = (
      key: string,
      type = 'trial-judge',
      day = '2026-12-20',
      state = 'CO',
      rows = statute,
    ) =>
      officePay({
        office: office({
          jurisdiction_kind: 'state',
          jurisdiction_key: 'state:' + state,
          office_type_id: type,
          template_key: key,
        }),
        template: [],
        county: null,
        inputs: { statute: rows, register: [] },
        now: new Date(day),
      });
    expect(rate('supreme-court-justice', 'state-appellate-judge').columns.pay_annual_cents).toBe(
      22_130_200,
    );
    expect(rate('court-of-appeals-judge', 'state-appellate-judge').columns.pay_annual_cents).toBe(
      21_253_500,
    );
    const courts = [
      ...Array.from({ length: 23 }, (_, i) => 'district-court-judge-' + String(i + 1)),
      'denver-probate-court-judge',
      'denver-juvenile-court-judge',
    ];
    for (const key of courts) {
      const result = rate(key);
      expect(result.columns.pay_annual_cents, key).toBe(20_376_800);
      expect(result.meta['pay_amount_cents']?.rule_citation).toContain(
        'FY 2026-27 annual base rounded to whole dollars',
      );
      expect(result.conflicts).toEqual([]);
    }
    // C.R.S. 13-6-201(2)(b) supplies the Class B list expressly incorporated by 13-30-103(1)(j).
    for (const county of [
      'Adams',
      'Arapahoe',
      'Boulder',
      'Douglas',
      'Eagle',
      'El Paso',
      'Fremont',
      'Garfield',
      'Jefferson',
      'La Plata',
      'Larimer',
      'Mesa',
      'Montezuma',
      'Montrose',
      'Pueblo',
      'Summit',
      'Weld',
      'Broomfield',
    ]) {
      const key = 'county-court-judge-' + county.toLowerCase().replace(' ', '-');
      expect(rate(key).columns.pay_annual_cents, key).toBe(19_500_100);
    }
    for (const key of [
      'district-court-judge-24',
      'district-court-judge-01',
      'county-court-judge-weld-associate',
      'county-court-judge-alamosa',
      'county-court-judge-elbert',
      'denver-county-court-judge',
      'supreme-court-justice',
      'chief-judge',
    ]) {
      expect(rate(key).columns.pay_annual_cents, key).toBeNull();
    }
    const firstCourt = 'district-court-judge-1';
    for (const day of ['2026-06-30', '2026-07-01', '2027-06-30', '2027-07-01']) {
      const expected = day === '2026-07-01' || day === '2027-06-30';
      const result = rate(firstCourt, 'trial-judge', day);
      expect(result.columns.pay_annual_cents !== null, day).toBe(expected);
      expect(
        cachedPayInForce(rate(firstCourt).meta['pay_amount_cents'], day, 20_376_800, 'trial-judge'),
        day,
      ).toBe(expected);
    }
    expect(rate(firstCourt, 'trial-judge', '2026-12-20', 'UT').columns.pay_annual_cents).toBeNull();
    expect(
      rate(
        firstCourt,
        'trial-judge',
        '2026-12-20',
        'CO',
        statute.map((row) => ({ ...row, grounded: {} })),
      ).columns.pay_annual_cents,
    ).toBeNull();
  });

  it('checks the effective term and the exact template on reused Colorado schedules', () => {
    const item = entry('CO', 'co-county-officers-iv-a');
    const draft = office({
      template_key: 'county-assessor',
      unit_name: 'Lake County',
      office_type_id: 'county-assessor',
    });
    const row = StatutePayRowSchema.parse({
      ...item,
      state: 'CO',
      grounded: {
        pay: { grounded: true, checked_at: '2026-12-20T00:00:00.000Z', reason: 'grounded' },
      },
    });
    const rate = (day: string, rule = row, candidate = draft) =>
      officePay({
        office: candidate,
        template: [],
        county: null,
        inputs: { register: [], statute: [rule] },
        now: new Date(day),
      }).columns.pay_annual_cents;
    expect(rate('2026-08-11')).toBeNull();
    expect(rate('2026-08-12')).toBe(9_033_000);
    expect(rate('2027-12-31')).toBe(9_033_000);
    expect(rate('2028-01-01')).toBe(9_033_000);
    expect(rate('2029-01-01')).toBeNull();
    expect(rate('2026-12-20', { ...row, grounded: {} })).toBeNull();
    expect(rate('2026-12-20', row, { ...draft, template_key: 'county-coroner' })).toBeNull();
    if (!row.pay) throw new Error('Missing rate');
    const legacy = {
      ...row,
      pay: { ...row.pay, source_url: CO_PREVIOUS_COUNTIES },
      applies_to: { ...row.applies_to },
    };
    delete legacy.applies_to.template_key_pattern;
    expect(rate('2026-12-20', legacy)).toBeNull();
    expect(cachedPayInForce(legacy.pay, '2026-12-20', legacy.pay.amount_cents)).toBe(false);
  });

  it('every Colorado county takes exactly one category, and home rule governments none', () => {
    const shared = file('CO').entries.filter((e) => e.key.startsWith('co-county-officers-'));
    const named = COLORADO.flatMap(([, , , counties]) => counties);
    expect(named).toHaveLength(60);
    for (const name of named) {
      const unit = office({ template_key: 'county-commission', unit_name: `${name} County` });
      expect(shared.filter((e) => statuteApplies(e.applies_to, unit))).toHaveLength(1);
    }
    for (const name of [
      'Weld County',
      'Pitkin County',
      'Denver County',
      'Broomfield County',
      'Adams City',
    ]) {
      const unit = office({ template_key: 'county-commission', unit_name: name });
      expect(file('CO').entries.filter((e) => statuteApplies(e.applies_to, unit))).toEqual([]);
    }
    // A city in a listed county is not the county.
    expect(
      shared.some((e) =>
        statuteApplies(
          e.applies_to,
          office({
            template_key: 'county-commission',
            jurisdiction_kind: 'city',
            unit_name: 'Mesa County',
          }),
        ),
      ),
    ).toBe(false);
  });

  it('a statute scoped to a district function or name reaches only those districts', () => {
    const fire = entry('FL', 'fl-fire-control-district-maximum');
    const district = (fn: string | null, name: string) =>
      office({
        jurisdiction_kind: 'special_district',
        special_district_function: fn,
        unit_name: name,
        office_type_id: 'fire-district-board',
      });
    expect(
      statuteApplies(
        fire.applies_to,
        district('24 - LOCAL FIRE PROTECTION', 'North Fixture Fire Control District'),
      ),
    ).toBe(true);
    expect(
      statuteApplies(fire.applies_to, district('40 - HOSPITALS', 'Fixture Hospital District')),
    ).toBe(false);
    const cdd = entry('FL', 'fl-community-development-district-maximum');
    expect(
      statuteApplies(
        cdd.applies_to,
        district(null, 'Fixture Lakes Community Development District'),
      ),
    ).toBe(true);
    expect(statuteApplies(cdd.applies_to, district(null, 'Fixture Water Control District'))).toBe(
      false,
    );
    const board = entry('OH', 'oh-board-of-education-maximum');
    const school = (name: string) =>
      office({
        jurisdiction_kind: 'school_district',
        unit_name: name,
        office_type_id: 'school-board',
      });
    expect(statuteApplies(board.applies_to, school('Fixture City School District'))).toBe(true);
    expect(
      statuteApplies(board.applies_to, school('Fixture Exempted Village School District')),
    ).toBe(true);
    expect(
      statuteApplies(board.applies_to, school('Fixture Joint Vocational School District')),
    ).toBe(false);
  });

  it('no entry carries both pay and a maximum, and no office type takes both for the same units', () => {
    for (const state of ['FL', 'CA', 'OH', 'CO']) {
      const entries = file(state).entries;
      for (const e of entries) {
        expect(e.pay !== null && e.pay_max !== null, `${state} ${e.key}`).toBe(false);
      }
      const scope = (e: StatutePayEntry, type: string) => `${type} ${JSON.stringify(e.applies_to)}`;
      const paid = new Set(
        entries
          .filter((e) => e.pay !== null)
          .flatMap((e) => e.office_types.map((t) => scope(e, t))),
      );
      const capped = entries
        .filter((e) => e.pay_max !== null)
        .flatMap((e) => e.office_types.map((t) => scope(e, t)));
      expect(
        capped.filter((key) => paid.has(key)),
        state,
      ).toEqual([]);
    }
  });

  it('every quote is cited to an https page and names its statute', () => {
    for (const state of ['FL', 'OH', 'CO']) {
      for (const e of file(state).entries) {
        const parts = [
          e.pay,
          e.pay_max,
          e.benefits?.health ?? null,
          e.benefits?.retirement ?? null,
          e.full_time,
          e.hours_per_week,
        ];
        for (const part of parts) {
          if (part === null) continue;
          expect(part.source_url.startsWith('https://'), e.key).toBe(true);
          expect(part.citation, e.key).toMatch(
            /^(Ch\. 2026-232,|Fla\. (?:Stat\.|Const\.)|R\.C\.|C\.R\.S\.) /,
          );
        }
      }
    }
  });
});
