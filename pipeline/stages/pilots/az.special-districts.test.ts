// Arizona's special-district fragment checked alone, its classifier run over every Arizona special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Apache (04001), Maricopa (04013), Pima (04019) and Yavapai (04025)
// counties: one district of each block (two special health care districts and two fire districts)
// and one no block classifies, before the folder is the state (D-950, D-951). Every expected value
// below is worked by hand from the fragment, the part and the saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azRules } from '@citizenrun/rules/states/az';
import { azSpecialDistrictsPart } from '@citizenrun/rules/states/az/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'az',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

type ListingRow = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly function_name: string | null;
  readonly county_geoid: string | null;
  readonly active: boolean;
};

async function listing(): Promise<readonly ListingRow[]> {
  return JSON.parse(await readFile(join(FIXTURE, 'listing.json'), 'utf8')) as ListingRow[];
}

function unitOf(row: ListingRow): ExpandUnit {
  const key = `census:${row.pid6}`;
  return {
    key,
    kind: 'special_district',
    name: row.unit_name,
    population: null,
    censusActive: row.active,
    timezone: null,
    unitTypeCode: null,
    functionName: row.function_name,
    schoolLevel: null,
    countyGeoid: row.county_geoid,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${key}`,
    exactViaKeys: [],
  };
}

/** The key of the block a listing row falls in, or null when none classifies it. */
function blockOf(row: ListingRow, template: StateTemplate): string | null {
  const match = matchUnit(unitOf(row), template);
  return match.kind === 'special_district'
    ? (template.special_districts[match.index]?.key ?? null)
    : null;
}

/** The part with the ids of the sections fragmentTemplateForTest stubs, which give nothing. */
function withStubbedIds(template: StateTemplate): StateRules {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...templateOfficeEntries(template).map(({ entry }) => entry),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(entries.map((e) => e.schedule))].filter(
      (id) => !azSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !azSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'AZ',
    holidays: (year) => ({ state: 'AZ', year, holidays: federalHolidays(year) }),
    parts: [azSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'az-special-districts-'));
  const templatePath = join(tmp, 'az.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(pid6: string) {
  return officesOf(run, `census:${pid6}`).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function board(pid6: string, title: string, type: string, seats: number) {
  return [[title, type, seats, false, `county_approx:census:${pid6}`]];
}

function placeholder(pid6: string, title: string) {
  return [[title, 'special-district-other', 1, true, `county_approx:census:${pid6}`]];
}

function electionDates(pid6: string): readonly (readonly [string, string])[] {
  return officesOf(run, `census:${pid6}`).flatMap((o) =>
    electionsOf(run, o.slug).map((e) => [e.election_date, e.kind] as const),
  );
}

describe('Arizona special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'AZ' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...azSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...azSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it("blocks keep D-321's order and each elected board has its statutory size", async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.office_type,
          o.seats.count?.value ?? null,
          o.term_years?.value ?? null,
          o.schedule,
          o.elected_in_part?.value ?? false,
        ]),
      ]),
    ).toEqual([
      [
        'fire-district',
        true,
        [
          ['fire-district-board', 5, 4, 'az_district_fire', true],
          ['fire-district-board', null, 4, 'az_district_fire', false],
        ],
      ],
      ['irrigation-water-delivery-district', false, []],
      ['irrigation-district', false, []],
      [
        'hospital-district',
        true,
        [['hospital-district-board', 5, 4, 'az_district_hospital', true]],
      ],
      [
        'special-health-care-district',
        true,
        [
          ['hospital-district-board', 5, 4, 'az_district_general', true],
          ['hospital-district-board', 5, 4, 'az_district_general', false],
        ],
      ],
      ['electrical-district', false, []],
      ['regional-transportation-authority', false, []],
      ['agricultural-improvement-district', false, []],
      ['power-district', false, []],
      ['flood-control-irrigation-or-drainage-district', false, []],
      ['fire-and-medical-authority', false, []],
      ['multipurpose-facilities-district', false, []],
      ['county-water-authority', false, []],
    ]);
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(346);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'agricultural-improvement-district active': 1,
      'county-water-authority active': 1,
      'electrical-district active': 6,
      'fire-and-medical-authority active': 2,
      'fire-district active': 143,
      'flood-control-irrigation-or-drainage-district active': 11,
      'hospital-district active': 10,
      'irrigation-district active': 36,
      'irrigation-district inactive': 1,
      'irrigation-water-delivery-district active': 87,
      'multipurpose-facilities-district active': 1,
      'none active': 42,
      'power-district active': 1,
      'regional-transportation-authority active': 1,
      'special-health-care-district active': 3,
    });
  });

  it('the listing fixture carries its sidecar', async () => {
    const meta = SidecarSchema.parse(
      JSON.parse(await readFile(join(FIXTURE, 'listing.json.meta.json'), 'utf8')),
    );
    const text = await readFile(join(FIXTURE, 'listing.json'), 'utf8');
    expect(meta.url).toBe(
      'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
    );
    expect(meta.transformations?.join(' ')).toContain('346 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a special district of each elected block gets its board', () => {
    expect(unitOffices('224345')).toEqual(
      board(
        '224345',
        'Chandler (maricopa) County Island Fire District Board',
        'fire-district-board',
        5,
      ),
    );
    expect(unitOffices('205803')).toEqual(
      board(
        '205803',
        'Central Yavapai Hospital District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
    expect(unitOffices('216109')).toEqual(
      board(
        '216109',
        'Maricopa County Special Health Care District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
    expect(unitOffices('122757')).toEqual(
      board(
        '122757',
        'Northern Apache County Special Health Care District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
  });

  it('a fire district whose board size no source fixes gets a board with unknown seat count', () => {
    // 48-803(A): three, five or seven members depending on population estimate or board vote, so
    // the general fire-district entry uses `seat_count_known: false` and expands to one seat.
    expect(unitOffices('100273')).toEqual(
      board('100273', 'Daisy Mountain Fire District Board', 'fire-district-board', 1),
    );
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Irrigation (48-2917: holders of title), irrigation water delivery (48-3444(D): one vote per
    // one-fifth acre), agricultural improvement (48-2309), power (48-1508) and electrical (48-1713)
    // districts: landowners vote; the regional transportation authority (48-5303): the regional
    // council's members govern.
    for (const pid6 of ['122767', '141371', '141360', '192361', '100275', '214891']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('184349')).toEqual(
      placeholder('184349', 'Fountain Hills Sanitary District'),
    );
  });

  it('elections follow the schedules', () => {
    // Today is 9 December 2026; the expansion writes the elections from 400 days before it to
    // 1,095 days after (5 November 2025 to 8 December 2029). The boards elected in part elect at
    // each general election of even years: 3 November 2026 and 7 November 2028. The special health
    // care districts outside the county of two million elect their whole board every fourth year,
    // in years no source read gives, so they have no election (D-923).
    const general: readonly (readonly [string, string])[] = [
      ['2026-11-03', 'general'],
      ['2028-11-07', 'general'],
    ];
    for (const pid6 of ['224345', '100273', '205803', '216109']) {
      expect(electionDates(pid6), pid6).toEqual(general);
    }
    expect(electionDates('122757')).toEqual([]);
    expect(electionDates('184349')).toEqual([]);
  });

  it('each board elected in part has its seats up unknown', () => {
    for (const pid6 of ['224345', '205803', '216109']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/az), expanded with the
// registered Arizona module over this family's saved units. Every expected value is written by
// hand from the fragment's cited sections of the Arizona Revised Statutes.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'az');
const ARS = 'https://www.azleg.gov/ars/';
const ISLAND_FIRE = 'census:224345'; // Chandler (Maricopa) County Island Fire District
const DAISY_MOUNTAIN = 'census:100273'; // Daisy Mountain Fire District (unknown seat count)
const HOSPITAL = 'census:205803'; // Central Yavapai Hospital District
const MARICOPA_HEALTH = 'census:216109'; // Maricopa County Special Health Care District
const APACHE_HEALTH = 'census:122757'; // Northern Apache County Special Health Care District

type PowerRow = [string, number, string | null, string | null];

function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** 48-5541(5) and 48-5565(A): both special health care boards. */
const HEALTH_CARE_POWERS: readonly PowerRow[] = [
  [
    'public-hospital-governance',
    3,
    'Operate and maintain, or provide for the operation and maintenance of, at one or more locations in the district, a hospital, freestanding urgent care centers, medical clinics, nursing care institutions, a combined hospital and nursing care institution',
    `${ARS}48/05541.htm`,
  ],
  [
    'property-tax-levy',
    2,
    "A special health care district shall certify to the county board of supervisors an amount to levy as a secondary property tax on all taxable property in the district for expenses of the district, for maintaining and operating the district's facilities and for payments for professional and other services to the district.",
    `${ARS}48/05565.htm`,
  ],
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  // 48-853(A)(12) and 48-805(A)(2).
  [ISLAND_FIRE]: [
    [
      'property-tax-levy',
      2,
      'Assess and levy a secondary property tax to pay for the costs of the fire protection service or emergency medical service except for those services regulated by title 36, chapter 21.1.',
      `${ARS}48/00853.htm`,
    ],
    [
      'public-employee-bargaining',
      3,
      'Determine the compensation payable to district personnel.',
      `${ARS}48/00805.htm`,
    ],
  ],
  // 48-1907(A)(5) and 48-1914(A).
  [HOSPITAL]: [
    [
      'public-hospital-governance',
      3,
      'Provide for the operation and maintenance at a single location within the district of a hospital, urgent care center, combined hospital and ambulance service when authorized to do so pursuant to title 36, chapter 21.1, article 2, or combined urgent care center and ambulance service, when authorized to do so pursuant to title 36, chapter 21.1, article 2, owned or operated by the district.',
      `${ARS}48/01907.htm`,
    ],
    [
      'property-tax-levy',
      2,
      'Annually, not later than July 15, the board of directors shall furnish to the board of supervisors of the county in which the district or any part thereof is located a report of the operation of the district for the past year together with an estimate in writing of the amount of money needed to be raised by taxation for all purposes required or authorized by this article during the next fiscal year.',
      `${ARS}48/01914.htm`,
    ],
  ],
  [MARICOPA_HEALTH]: HEALTH_CARE_POWERS,
  [APACHE_HEALTH]: HEALTH_CARE_POWERS,
};

describe('Arizona statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: azRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    expect(found, jurisdictionKey).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  function powersOf(jurisdictionKey: string): PowerRow[] {
    const office = onlyOffice(jurisdictionKey);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPowerId);
  }

  function entry(key: string) {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no office entry ${key}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    for (const [key, expected] of Object.entries(STATUTE_POWERS)) {
      expect(powersOf(key), key).toEqual([...expected].sort(byPowerId));
    }
    // The general fire district entry (`seat_count_known: false`) carries no statute powers, and
    // fire-district-board has no national default.
    expect(onlyOffice(DAISY_MOUNTAIN).placeholder).toBe(false);
    expect(onlyOffice(DAISY_MOUNTAIN).office_type_id).toBe('fire-district-board');
    expect(powersOf(DAISY_MOUNTAIN)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 48-852(E): four years from the first day of the month after the election, which 48-802(D)(3)
    // holds in November: the first of December.
    const fire = entry('county-island-fire-district-board');
    expect(fire.term_start).toEqual({
      value: { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: `${ARS}48/00852.htm`,
      quote:
        "Thereafter, the term of office of each district board member shall be four years from the first day of the month next following such member's election.",
      citation: 'A.R.S. § 48-852(E)',
    });
    if (fire.term_start !== null) {
      expect(termStartDate(fire.term_start.value, 2026)).toBe('2026-12-01');
      expect(termStartDate(fire.term_start.value, 2028)).toBe('2028-12-01');
    }
    // Hospital (A.R.S. 48-1908(B)) and special health care (A.R.S. 48-5503) directors begin on the
    // first day of the month or first Monday following declaration of election, expressed as windows.
    expect(entry('hospital-district-directors').term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'fixed', month: 12, day: 1, year_offset: 0 },
      not_after: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
    });
    for (const key of [
      'maricopa-special-health-care-district-directors',
      'special-health-care-district-directors',
    ]) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'fixed', month: 11, day: 9, year_offset: 0 },
        not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
      });
    }
  });

  it('school and district pay and ceilings', () => {
    // 48-852(C) and 48-1909: the county island fire board and hospital directors serve without
    // compensation.
    for (const key of [ISLAND_FIRE, HOSPITAL]) {
      const office = onlyOffice(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual(['none', 0, 'year', 0, null, null]);
    }
    // 48-5505: special health care directors serve without compensation (reimbursement/per diem
    // aside), so the office records unpaid compensation with no maximum.
    for (const key of [MARICOPA_HEALTH, APACHE_HEALTH]) {
      const office = onlyOffice(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual(['none', 0, 'year', 0, null, null]);
    }
    for (const key of [
      'maricopa-special-health-care-district-directors',
      'special-health-care-district-directors',
    ]) {
      expect(entry(key).pay, key).toMatchObject({
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        source_url: `${ARS}48/05505.htm`,
        citation: 'A.R.S. § 48-5505',
      });
    }
  });
});
