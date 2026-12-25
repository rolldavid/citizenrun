// Idaho's special-district fragment checked alone, its classifier run over every Idaho special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Ada (16001), Canyon (16027) and Power (16077) counties: one district
// of each block (two countywide highway districts) and one no block classifies, before the folder is
// the state (D-950, D-951). Every expected value below is worked by hand from the fragment, the
// part and the saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { idRules } from '@citizenrun/rules/states/id';
import { idSpecialDistrictsPart } from '@citizenrun/rules/states/id/special-districts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'id',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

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
      (id) => !idSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !idSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'ID',
    holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
    parts: [idSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'id-special-districts-'));
  const templatePath = join(tmp, 'id.yaml');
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

function electionDates(pid6: string): readonly (readonly [string, string])[] {
  return officesOf(run, `census:${pid6}`).flatMap((o) =>
    electionsOf(run, o.slug).map((e) => [e.election_date, e.kind] as const),
  );
}

describe('Idaho special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'ID' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...idSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...idSpecialDistrictsPart.trackSets].sort(),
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
        ]),
      ]),
    ).toEqual([
      [
        'fire-protection-district',
        true,
        [['fire-district-board', 3, 4, 'id_district_november_odd']],
      ],
      ['water-sewer-district', true, [['water-district-board', 5, 6, 'id_district_may_odd']]],
      ['ground-water-district', false, []],
      ['irrigation-district', false, []],
      ['water-district-watermaster', false, []],
      ['drainage-district', false, []],
      ['flood-control-district', false, []],
      ['hospital-district', true, [['hospital-district-board', 7, 6, 'id_district_may_odd']]],
      [
        'soil-water-conservation-district',
        true,
        [['soil-water-conservation-board', 5, 4, 'id_district_november_odd']],
      ],
      [
        'cemetery-maintenance-district',
        true,
        [['special-district-other', 3, 4, 'id_district_november_odd']],
      ],
      [
        'countywide-highway-district',
        true,
        [
          ['special-district-other', 5, 4, 'id_district_ada_highway'],
          ['special-district-other', 3, 4, 'id_district_general_even'],
        ],
      ],
      ['highway-district', true, [['special-district-other', 3, 4, 'id_district_may_odd']]],
      ['library-district', true, [['special-district-other', 5, 4, 'id_district_may_odd']]],
      ['recreation-district', true, [['special-district-other', 3, 4, 'id_district_november_odd']]],
      ['housing-authority', false, []],
      ['auditorium-district', true, [['special-district-other', 5, 6, 'id_district_may_odd']]],
      ['regional-public-transportation-authority', false, []],
      ['irrigation-flood-or-watershed-district', false, []],
    ]);
    // Each board is elected in parts with no split a source gives per district (D-993 item 1).
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
        expect(office.elected_in_part?.value, office.key).toBe(true);
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(803);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'auditorium-district active': 4,
      'cemetery-maintenance-district active': 183,
      'countywide-highway-district active': 3,
      'drainage-district active': 32,
      'fire-protection-district active': 155,
      'flood-control-district active': 14,
      'ground-water-district active': 13,
      'highway-district active': 60,
      'hospital-district active': 13,
      'housing-authority active': 11,
      'irrigation-district active': 61,
      'irrigation-district inactive': 1,
      'irrigation-flood-or-watershed-district active': 6,
      'library-district active': 57,
      'none active': 11,
      'recreation-district active': 35,
      'regional-public-transportation-authority active': 1,
      'soil-water-conservation-district active': 50,
      'water-district-watermaster active': 3,
      'water-sewer-district active': 89,
      'water-sewer-district inactive': 1,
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
    expect(meta.transformations?.join(' ')).toContain('803 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a special district of each block gets its board', () => {
    expect(unitOffices('102412')).toEqual(
      board(
        '102412',
        'Whitney Fire Protection District Board of Commissioners',
        'fire-district-board',
        3,
      ),
    );
    expect(unitOffices('144988')).toEqual(
      board('144988', 'Eagle Sewer District Board of Directors', 'water-district-board', 5),
    );
    expect(unitOffices('145338')).toEqual(
      board(
        '145338',
        'Power County Hospital District Board of Trustees',
        'hospital-district-board',
        7,
      ),
    );
    expect(unitOffices('192472')).toEqual(
      board(
        '192472',
        'Ada Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
      ),
    );
    expect(unitOffices('144977')).toEqual(
      board(
        '144977',
        'Meridian Cemetery District Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
    expect(unitOffices('145105')).toEqual(
      board(
        '145105',
        'Nampa Highway District 1 Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
    expect(unitOffices('144992')).toEqual(
      board('144992', 'Meridian Library District Board of Trustees', 'special-district-other', 5),
    );
    expect(unitOffices('201594')).toEqual(
      board(
        '201594',
        'Western Ada Recreation District Board of Directors',
        'special-district-other',
        3,
      ),
    );
    expect(unitOffices('144991')).toEqual(
      board(
        '144991',
        'Greater Boise Auditorium District Board of Directors',
        'special-district-other',
        5,
      ),
    );
  });

  it('countywide highway districts take the size their section sets', () => {
    // 40-1404A gives the Ada County Highway District five subdistricts; 40-1404 gives three.
    expect(unitOffices('102416')).toEqual(
      board(
        '102416',
        'Ada County Highway District Board of Commissioners',
        'special-district-other',
        5,
      ),
    );
    expect(unitOffices('124808')).toEqual(
      board(
        '124808',
        'Power County Highway District Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Ground water (42-5210: votes per cubic foot per second), irrigation (43-111: votes per acre),
    // drainage (42-2910: the court appoints), flood control (42-3111: the board appoints), housing
    // authorities (50-1910: the mayor appoints) and the regional transit authority (40-2106).
    for (const pid6 of ['198383', '144979', '102410', '145110', '201593', '214395']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('a landowner-voter irrigation lateral district gets no office', () => {
    // Idaho Code 43-201 / 43-111: landowners vote by acreage, so no public office.
    expect(unitOffices('137861')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Today is 7 December 2026; the expansion writes the elections from 400 days before it to 1,095
    // days after (2 November 2025 to 6 December 2029). The May boards elect on the third Tuesday in
    // May of odd years (18 May 2027, 15 May 2029); the November boards on the Tuesday after the first
    // Monday in November of odd years (4 November 2025, 2 November 2027, 6 November 2029); Power
    // County's countywide board at the even-year general elections (3 November 2026, 7 November
    // 2028); the Ada County Highway District at the 2026 general and no contest written from 2028
    // (40-1404A(3)).
    const may: readonly (readonly [string, string])[] = [
      ['2027-05-18', 'general'],
      ['2029-05-15', 'general'],
    ];
    const november: readonly (readonly [string, string])[] = [
      ['2025-11-04', 'general'],
      ['2027-11-02', 'general'],
      ['2029-11-06', 'general'],
    ];
    for (const pid6 of ['144988', '145338', '145105', '144992', '144991']) {
      expect(electionDates(pid6), pid6).toEqual(may);
    }
    for (const pid6 of ['102412', '192472', '144977', '201594']) {
      expect(electionDates(pid6), pid6).toEqual(november);
    }
    expect(electionDates('124808')).toEqual([
      ['2026-11-03', 'general'],
      ['2028-11-07', 'general'],
    ]);
    expect(electionDates('102416')).toEqual([['2026-11-03', 'general']]);
    expect(electionDates('137861')).toEqual([]);
  });

  it('each elected board has its seats up unknown', () => {
    for (const pid6 of ['102412', '144988', '145338', '124808']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/id), expanded with the
// registered Idaho module over this family's saved units. Every expected value is written by hand
// from the fragment's cited sections of the Idaho Code.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'id');
const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';
const FIRE = 'census:102412'; // Whitney Fire Protection District
const WATER = 'census:144988'; // Eagle Sewer District
const HOSPITAL = 'census:145338'; // Power County Hospital District
const CONSERVATION = 'census:192472'; // Ada Soil and Water Conservation District
const CEMETERY = 'census:144977'; // Meridian Cemetery District
const ADA_HIGHWAY = 'census:102416'; // Ada County Highway District
const POWER_HIGHWAY = 'census:124808'; // Power County Highway District (countywide)
const HIGHWAY = 'census:145105'; // Nampa Highway District 1
const LIBRARY = 'census:144992'; // Meridian Library District
const RECREATION = 'census:201594'; // Western Ada Recreation District
const AUDITORIUM = 'census:144991'; // Greater Boise Auditorium District
const IRRIGATION_LATERAL = 'census:137861'; // Caldwell Irrigation Lateral District (landowner-voter)

type PowerRow = [string, number, string | null, string | null];

/** The expansion's row order is not the template's; compare by power id. */
function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

const COUNTYWIDE_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'The highway commissioners of a county-wide highway district shall exercise all of the powers and duties provided in chapter 13, title 40 , Idaho Code, and are empowered to make highway ad valorem tax levies as provided by chapter 8, title 40 , Idaho Code.',
    `${CODE}Title40/T40CH14/SECT40-1406/`,
  ],
  [
    'local-transport-funding',
    3,
    'The district shall specifically be responsible for all county secondary and city highways and is hereby recognized as a body politic of this state.',
    `${CODE}Title40/T40CH14/SECT40-1406/`,
  ],
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  [FIRE]: [
    [
      'property-tax-levy',
      3,
      '(3) To levy and apply such taxes for purposes under its exclusive jurisdiction as are authorized by law, and to approve the annual district budget by resolution of the board.',
      `${CODE}Title31/T31CH14/SECT31-1417/`,
    ],
    [
      'public-employee-bargaining',
      3,
      '(7) To set compensation and benefit levels for employees, commissioners, contractors and agents.',
      `${CODE}Title31/T31CH14/SECT31-1417/`,
    ],
  ],
  [WATER]: [
    [
      'water-supply-rates',
      3,
      '(l) To fix and from time to time to increase or decrease water and sewer rates, tolls or charges for services or facilities furnished by the district, and to pledge such revenue for the payment of any indebtedness of the district.',
      `${CODE}Title42/T42CH32/SECT42-3212/`,
    ],
    [
      'property-tax-levy',
      3,
      'In addition to the other means providing revenue for such districts as herein provided, the board shall have power and authority to levy and collect ad valorem taxes on and against all taxable property within the district.',
      `${CODE}Title42/T42CH32/SECT42-3213/`,
    ],
  ],
  [HOSPITAL]: [
    [
      'public-hospital-governance',
      3,
      'h. To have the management, control and supervision of all the business and affairs of the district, and the construction, installation, operation and maintenance of district improvements therein or therefor.',
      `${CODE}Title39/T39CH13/SECT39-1331/`,
    ],
    [
      'property-tax-levy',
      3,
      'e. In addition to the other means providing revenue for such districts as herein provided, the board shall have the power and authority to levy and collect ad valorem taxes on and against all taxable property within the district, as hereinafter provided.',
      `${CODE}Title39/T39CH13/SECT39-1331/`,
    ],
  ],
  [CONSERVATION]: [
    [
      'soil-water-conservation',
      3,
      '(8) To develop comprehensive plans for the conservation of soil resources and for the control and prevention of soil erosion and for flood prevention or the conservation, development, utilization, and disposal of water within the district',
      `${CODE}Title22/T22CH27/SECT22-2722/`,
    ],
    [
      'public-employee-bargaining',
      3,
      '(8) The supervisors may employ a secretary, technical experts, and such other officers, agents, and employees, permanent and temporary, as they may require and shall determine their qualifications, duties and compensation.',
      `${CODE}Title22/T22CH27/SECT22-2721/`,
    ],
  ],
  [CEMETERY]: [
    [
      'property-tax-levy',
      3,
      'thereafter the cemetery board shall levy the taxes herein provided for.',
      `${CODE}Title27/T27CH1/SECT27-120/`,
    ],
    [
      'public-employee-bargaining',
      3,
      'The board shall fix the compensation, if any, to be paid to the commissioners and other officers named in this chapter, and of the agents and employees of the board to be paid out of the treasury of the district.',
      `${CODE}Title27/T27CH1/SECT27-119/`,
    ],
  ],
  [ADA_HIGHWAY]: COUNTYWIDE_POWERS,
  [POWER_HIGHWAY]: COUNTYWIDE_POWERS,
  [HIGHWAY]: [
    [
      'local-transport-funding',
      3,
      '(1) The commissioners of a highway district have exclusive general supervision and jurisdiction over all highways and public rights-of-way within their highway system, with full power to construct, maintain, repair, acquire, purchase and improve all highways within their highway system, whether directly or by their own agents and employees or by contract.',
      `${CODE}Title40/T40CH13/SECT40-1310/`,
    ],
    [
      'property-tax-levy',
      3,
      'The highway district board shall levy the taxes provided for.',
      `${CODE}Title40/T40CH8/SECT40-802/`,
    ],
    [
      'public-employee-bargaining',
      3,
      'The board shall fix the salary and benefits to be paid to the other officers and agents and employees of the highway district, to be paid out of the treasury of the highway district.',
      `${CODE}Title40/T40CH13/SECT40-1314/`,
    ],
  ],
  [LIBRARY]: [
    [
      'property-tax-levy',
      3,
      'For the maintenance and operation of the library district, the board of trustees may also levy upon the taxable property within the district a tax not to exceed six hundredths percent (.06%) of market value for assessment purposes.',
      `${CODE}Title33/T33CH27/SECT33-2724/`,
    ],
    [
      'public-employee-bargaining',
      3,
      '(2) The board shall fix and pay employee salaries and compensation, classify employees, adopt personnel policies, and discipline or discharge any library director or director team member for cause.',
      `${CODE}Title33/T33CH27/SECT33-2721/`,
    ],
    [
      'public-fund-investment',
      3,
      '(k) To invest any funds of the district in accordance with the public depository law and other applicable state and federal laws;',
      `${CODE}Title33/T33CH27/SECT33-2720/`,
    ],
  ],
  [RECREATION]: [
    [
      'property-tax-levy',
      3,
      '(3) The board shall by resolution fix the levy to be made for such district for such year',
      `${CODE}Title31/T31CH43/SECT31-4318/`,
    ],
    [
      'public-employee-bargaining',
      3,
      '(k) to hire and to dismiss all necessary agents, attorneys and other employees and to fix and pay their compensation and expenses out of the district funds;',
      `${CODE}Title31/T31CH43/SECT31-4317/`,
    ],
    [
      'public-fund-investment',
      3,
      '(o) to invest any funds of the district not then required for district purposes in any securities of the state or the United States or in time certificates of deposit of authorized public depositories;',
      `${CODE}Title31/T31CH43/SECT31-4317/`,
    ],
  ],
};

const JAN1_NEXT_YEAR = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

describe('Idaho statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: idRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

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

  function entryOf(officeKey: string) {
    const entry = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === officeKey);
    if (entry === undefined) {
      throw new Error(`no office entry ${officeKey}`);
    }
    return entry;
  }

  it('statute powers carry their quotes', () => {
    for (const [key, expected] of Object.entries(STATUTE_POWERS)) {
      expect(powersOf(key), key).toEqual([...expected].sort(byPowerId));
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Auditorium directors carry their cited property-tax and hotel/motel tax powers (67-4913,
    // 67-4917B); a landowner-voter irrigation lateral district gets no office.
    expect(powersOf(AUDITORIUM)).toEqual([
      [
        'property-tax-levy',
        3,
        'the board shall have power and authority to levy and collect property taxes on and against all taxable property within the district, provided said property taxes shall not exceed a levy of four-hundredths percent (.04%) of market value for assessment purposes',
        `${CODE}Title67/T67CH49/SECT67-4913/`,
      ],
      [
        'public-fund-investment',
        2,
        'The board shall have power and authority to levy a sales tax of not to exceed five percent (5%) of the receipts derived by hotels and motels within the district from the furnishing of hotel and motel rooms,',
        `${CODE}Title67/T67CH49/SECT67-4917B/`,
      ],
    ]);
    expect(officesOf(merged, IRRIGATION_LATERAL)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 31-1409(1): the second Monday of January after the election.
    const fire = entryOf('fire-protection-district-commissioners');
    expect(fire.term_start).toEqual({
      value: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
      source_url: `${CODE}Title31/T31CH14/SECT31-1409/`,
      quote:
        'The term of office for fire protection commissioners shall commence on the second Monday of January succeeding the general election.',
      citation: 'Idaho Code § 31-1409(1)',
    });
    // 22-2721(5), 31-4305, 40-1404 and 40-1404A(4): the first day of January after the election.
    expect(entryOf('soil-water-conservation-district-supervisors').term_start).toEqual({
      value: JAN1_NEXT_YEAR,
      source_url: `${CODE}Title22/T22CH27/SECT22-2721/`,
      quote:
        'The term of office of each supervisor shall be four (4) years commencing on the first day of January next following election, except that the two (2) supervisors who are first appointed shall be designated to serve for terms of two (2) years.',
      citation: 'Idaho Code § 22-2721(5)',
    });
    expect(entryOf('recreation-district-directors').term_start?.value).toEqual(JAN1_NEXT_YEAR);
    expect(entryOf('ada-county-highway-district-commissioners').term_start).toEqual({
      value: JAN1_NEXT_YEAR,
      source_url: `${CODE}Title40/T40CH14/SECT40-1404A/`,
      quote:
        '(4) The highway commissioners shall take office on January 1 of the year immediately following their election',
      citation: 'Idaho Code § 40-1404A(4)',
    });
    expect(entryOf('countywide-highway-district-commissioners').term_start?.value).toEqual(
      JAN1_NEXT_YEAR,
    );
    if (fire.term_start !== null) {
      // Elected 2 November 2027 and 6 November 2029.
      expect(termStartDate(fire.term_start.value, 2027)).toBe('2028-01-10');
      expect(termStartDate(fire.term_start.value, 2029)).toBe('2030-01-14');
    }
    expect(termStartDate(JAN1_NEXT_YEAR, 2026)).toBe('2027-01-01');
    // Highway district commissioners take office on July 1 following their May election (40-1304).
    expect(entryOf('highway-district-commissioners').term_start?.value).toEqual({
      month: 7,
      day: 1,
      nth_weekday: null,
      year_offset: 0,
    });
    expect(entryOf('highway-district-commissioners').term_start?.citation).toBe(
      'Idaho Code 40-1304',
    );
    // The water and sewer, hospital, cemetery, library and auditorium acts stay null.
    for (const key of [
      'water-sewer-district-directors',
      'hospital-district-trustees',
      'cemetery-maintenance-district-commissioners',
      'library-district-trustees',
      'auditorium-district-directors',
    ]) {
      expect(entryOf(key).term_start, key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // Each of these boards fixes its own members' pay: fire (31-1421(1)), hospital (39-1328, within
    // $600 a year), cemetery (27-119, within $25 a day), highway (40-1314(1)), the countywide
    // highway boards (40-1404, 40-1404A(4), by 40-1314), auditorium (67-4909), and water and sewer
    // (42-3209). Conservation supervisors receive no regular compensation (22-2721(6)). A maximum
    // is not a template field, so no local-pay office carries a pay column.
    for (const key of [
      'fire-protection-district-commissioners',
      'hospital-district-trustees',
      'cemetery-maintenance-district-commissioners',
      'highway-district-commissioners',
      'ada-county-highway-district-commissioners',
      'countywide-highway-district-commissioners',
      'auditorium-district-directors',
      'water-sewer-district-directors',
    ]) {
      expect(entryOf(key).pay, key).toEqual({ local: true });
    }
    expect(entryOf('soil-water-conservation-district-supervisors').pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: `${CODE}Title22/T22CH27/SECT22-2721/`,
      quote:
        'A supervisor shall receive no compensation for services from regular district funds, county funds authorized in section 22-2726, Idaho Code, or state funds authorized in section 22-2727, Idaho Code.',
      citation: 'Idaho Code § 22-2721(6)',
    });
    for (const key of [
      FIRE,
      WATER,
      HOSPITAL,
      CEMETERY,
      ADA_HIGHWAY,
      POWER_HIGHWAY,
      HIGHWAY,
      AUDITORIUM,
    ]) {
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
      ).toEqual([null, null, null, null, null, null]);
    }
    // Conservation supervisors (22-2721(6)), library trustees (33-2715(4)), and recreation
    // directors (31-4305) receive no regular compensation: pay of kind none.
    for (const key of [CONSERVATION, LIBRARY, RECREATION]) {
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
  });
});
