// North Dakota's special-district fragment checked alone and expanded in process over saved special
// districts (one per block the saved counties hold, a second park district and two that no block
// classifies) with the family's own rules part, before the folder is the state (D-950). Every
// expected value below is worked by hand from the fragment, the saved listing rows and the part;
// the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ndRules } from '@citizenrun/rules/states/nd';
import { ndSpecialDistrictsPart } from '@citizenrun/rules/states/nd/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nd',
  'special-districts',
);

// One saved unit per block the four saved counties hold.
const HARWOOD_FIRE = 'census:139517';
const TRI_COUNTY_IRRIGATION = 'census:153652';
const CASS_RURAL_WATER = 'census:236117';
const SOUTHWEST_WATER = 'census:206970';
const LAKE_AGASSIZ_WATER = 'census:215227';
const WESTERN_AREA_WATER = 'census:235952';
const NORTHWEST_HOSPITAL = 'census:110519';
const CASS_SOIL = 'census:153666';
const FARGO_PARK = 'census:212891';
const WEST_FARGO_PARK = 'census:153651';
const CASS_HOUSING = 'census:206960';
const CASSELTON_AIRPORT = 'census:110509';
const STARK_VECTOR = 'census:153931';
// And two that no block classifies.
const METRO_FLOOD_DIVERSION = 'census:251245';
const DIVIDE_AMBULANCE = 'census:153689';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(ndSpecialDistrictsPart.schedules);
  const trackSets = new Set(ndSpecialDistrictsPart.trackSets);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'ND',
    holidays: (year) => ({ state: 'ND', year, holidays: federalHolidays(year) }),
    parts: [ndSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'nd-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'nd.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string, string | null][] {
  return officesOf(run, jurisdictionKey)
    .flatMap((o) =>
      electionsOf(run, o.slug).map((e): [string, string, string, string | null] => [
        o.title,
        e.election_date,
        e.kind,
        e.party,
      ]),
    )
    .sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
}

const SWA_COUNTIES = [
  'Adams',
  'Billings',
  'Bowman',
  'Dunn',
  'Golden Valley',
  'Grant',
  'Hettinger',
  'Mercer',
  'Morton',
  'Oliver',
  'Slope',
  'Stark',
];
// 61-24.5-08 and the 2022 and 2024 calendars: these counties elect in 2002 + 4k.
const SWA_2002_CYCLE = new Set([
  'Bowman',
  'Golden Valley',
  'Hettinger',
  'Mercer',
  'Morton',
  'Stark',
]);

describe('North Dakota special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'ND' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...ndSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...ndSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['rural-fire-protection-district', false],
      ['irrigation-district', false],
      ['water-district', false],
      ['southwest-water-authority', true],
      ['lake-agassiz-water-authority', false],
      ['western-area-water-supply-authority', false],
      ['hospital-district', false],
      ['soil-conservation-district', true],
      ['park-district', true],
      ['housing-authority', false],
      ['airport-authority', false],
      ['vector-control-district', false],
      ['municipal-power-agency', false],
      ['ambulance-district', true],
      ['garrison-diversion-conservancy-district', true],
    ]);
  });

  it('no eligibility says registered voter', async () => {
    // North Dakota has no voter registration.
    const text = await readFile(FRAGMENT, 'utf8');
    expect(text).not.toMatch(/registered_voter/);
  });

  it('a special district of each block gets its board', () => {
    // 4.1-20-15: three elected supervisors.
    expect(offices(CASS_SOIL)).toEqual([
      [
        'Cass County Soil Conservation District Supervisor',
        'soil-water-conservation-board',
        3,
        false,
      ],
    ]);
    // 61-24.5-04: one director from each county, two from Dickinson and one from Mandan.
    expect(offices(SOUTHWEST_WATER)).toEqual(
      [
        ...SWA_COUNTIES.map((c): Row => [
          `Southwest Water Authority Director, ${c} County`,
          'water-district-board',
          1,
          false,
        ]),
        ['Southwest Water Authority Director, City of Dickinson', 'water-district-board', 2, false],
        ['Southwest Water Authority Director, City of Mandan', 'water-district-board', 1, false],
      ].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    );
    for (const o of officesOf(run, SOUTHWEST_WATER)) {
      expect(o.district_key, o.title).toBe(`county_approx:${SOUTHWEST_WATER}`);
    }
  });

  it('a park district gets its commissioners', () => {
    // Fargo's own site: "The five Commissioners are elected at large".
    expect(offices(FARGO_PARK)).toEqual([
      ['Fargo Park District Commissioner', 'special-district-other', 5, false],
    ]);
    // 40-49-05: five or three, as the city decided; West Fargo's count is not read, so it gets the
    // unsized park-district board entry.
    expect(offices(WEST_FARGO_PARK)).toEqual([
      ['West Fargo Park District Board', 'special-district-other', 1, false],
    ]);
    expect(officesOf(run, WEST_FARGO_PARK)[0]?.seat_count_known).toBe(false);
    expect(elections(WEST_FARGO_PARK).map((e) => e.slice(1))).toEqual([
      ['2026-06-09', 'general', null],
      ['2028-06-13', 'general', null],
    ]);
  });

  it('an appointed district gets no office', () => {
    // Property owners (18-10-05, 23-30-05), landowners (61-05-01(2)) or participating members
    // (61-35-09(2)) vote, or member governments and appointing bodies choose the board (61-39-03,
    // 61-40-03, 23-11-05, 2-06-03, 23-24-05).
    for (const key of [
      HARWOOD_FIRE,
      TRI_COUNTY_IRRIGATION,
      CASS_RURAL_WATER,
      LAKE_AGASSIZ_WATER,
      WESTERN_AREA_WATER,
      NORTHWEST_HOSPITAL,
      CASS_HOUSING,
      CASSELTON_AIRPORT,
      STARK_VECTOR,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A rural ambulance service district elects five to ten directors (11-28.3-06) under the
    // ambulance-district block with seat count unknown; the flood diversion authority has no block.
    expect(offices(DIVIDE_AMBULANCE)).toEqual([
      ['Divide County Rural Ambulance Service District Board', 'special-district-other', 1, false],
    ]);
    expect(officesOf(run, DIVIDE_AMBULANCE)[0]?.seat_count_known).toBe(false);
    expect(elections(DIVIDE_AMBULANCE).map((e) => e.slice(1))).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(offices(METRO_FLOOD_DIVERSION)).toEqual([
      ['Metro Flood Diversion Authority', 'special-district-other', 1, true],
    ]);
    expect(elections(METRO_FLOOD_DIVERSION), METRO_FLOOD_DIVERSION).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Today 2026-12-14: the window holds 2026's elections and 2028's. The supervisors are elected
    // in part at each general election (4.1-20-18(1)) and Fargo's commissioners at each city
    // election (40-49-05(3), 40-49-07).
    expect(elections(CASS_SOIL).map((e) => e.slice(1))).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(FARGO_PARK).map((e) => e.slice(1))).toEqual([
      ['2026-06-09', 'general', null],
      ['2028-06-13', 'general', null],
    ]);
    // Southwest Water Authority (61-24.5-08): a county director at the primary in its group's
    // years, 2002 + 4k or 2004 + 4k; Dickinson's two seats one in each; Mandan's 2010 + 4k, so
    // its next after 2026 is 2030, outside the window.
    const director = (name: string, date: string, kind: string): [string, string, string, null] => [
      `Southwest Water Authority Director, ${name}`,
      date,
      kind,
      null,
    ];
    const expected = [
      ...SWA_COUNTIES.flatMap((c) =>
        SWA_2002_CYCLE.has(c)
          ? [
              director(`${c} County`, '2026-06-09', 'primary'),
              director(`${c} County`, '2030-06-11', 'primary'),
            ]
          : [director(`${c} County`, '2028-06-13', 'primary')],
      ),
      director('City of Dickinson', '2026-06-09', 'general'),
      director('City of Dickinson', '2028-06-13', 'general'),
      director('City of Mandan', '2026-06-09', 'general'),
      director('City of Mandan', '2030-06-11', 'general'),
    ].sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
    expect(elections(SOUTHWEST_WATER)).toEqual(expected);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/nd), expanded with the
// registered North Dakota module over this family's saved units. Every expected value is written by
// hand from the fragment's cited chapters.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nd');
const CENCODE = 'https://ndlegis.gov/cencode/';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

function byPower(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

// 61-24.5-09 and 61-24.5-10. The state water commission fixes what water users pay for the
// project's water (61-24.3-11), so the authority's contracts to furnish water are one of two
// bodies' say: water-supply-rates at 2, below its type's default of 3.
const SWA_POWERS: readonly PowerRow[] = (
  [
    [
      'water-supply-rates',
      2,
      'To enter into a contract or contracts for a supply of water from the United States or the state water commission and to sell, lease, and otherwise contract to furnish any such water for beneficial use to persons or entities within or outside the authority.',
      `${CENCODE}t61c24-5.pdf`,
    ],
    [
      'public-employee-bargaining',
      3,
      'To appoint and fix the compensation of such employees as the board shall deem necessary to conduct the business and affairs of the authority',
      `${CENCODE}t61c24-5.pdf`,
    ],
    [
      'public-fund-investment',
      3,
      'The board may invest any funds on hand, not needed for immediate disbursement or which are held in reserve for future payments, in bonds of the United States, certificates of deposit guaranteed or insured by the United States or an instrumentality or agency thereof, and bonds or certificates of indebtedness of the state of North Dakota or any of its political subdivisions.',
      `${CENCODE}t61c24-5.pdf`,
    ],
  ] as PowerRow[]
).sort(byPower);

// 4.1-20-24(1)(c), 4.1-20-24(1)(q)(1) and 4.1-20-20: the type's default (soil-water-conservation,
// 3) is carried with its quote, and two more powers are added.
const SOIL_POWERS: readonly PowerRow[] = (
  [
    [
      'soil-water-conservation',
      3,
      'To carry out preventive and control measures within the district, including engineering operations, methods of cultivation, the growing of vegetation, and changes in use of land, on lands owned or controlled by this state or any of its agencies, with the cooperation of the agency administering and having jurisdiction of the land, and on any other lands within the district upon obtaining the consent of the occupier of those lands or the necessary rights or interest in those lands.',
      `${CENCODE}t04-1c20.pdf`,
    ],
    [
      'property-tax-levy',
      3,
      'The supervisors may make a general fund tax levy, not exceeding two and one-half mills, for the payment of the expenses of the district',
      `${CENCODE}t04-1c20.pdf`,
    ],
    [
      'public-employee-bargaining',
      3,
      'The supervisors may employ necessary permanent and temporary officers, agents, or employees, and shall determine their qualifications, duties, and compensation.',
      `${CENCODE}t04-1c20.pdf`,
    ],
  ] as PowerRow[]
).sort(byPower);

// 40-49-12(7) and (5): special-district-other has no default, so these rows are the commissioners'
// only powers.
const PARK_POWERS: readonly PowerRow[] = (
  [
    [
      'property-tax-levy',
      3,
      'Levy taxes upon all the property within the district for the purpose of maintaining and improving parks, boulevards, and ways, and to defray the expenses of the district.',
      `${CENCODE}t40c49.pdf`,
    ],
    [
      'public-employee-bargaining',
      3,
      'Employ such engineers, surveyors, clerks, and other employees, including a police force, as may be necessary, define and prescribe their respective duties, and fix and pay their compensation.',
      `${CENCODE}t40c49.pdf`,
    ],
  ] as PowerRow[]
).sort(byPower);

describe('North Dakota statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ndRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function powersOf(jurisdictionKey: string): PowerRow[][] {
    return officesOf(merged, jurisdictionKey).map((office) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort(byPower),
    );
  }

  function entriesOf(blockKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    return block?.offices ?? [];
  }

  it('statute powers carry their quotes', () => {
    // All fourteen Southwest Water Authority offices (twelve counties, Dickinson, Mandan).
    expect(powersOf(SOUTHWEST_WATER)).toEqual(Array.from({ length: 14 }, () => SWA_POWERS));
    expect(powersOf(CASS_SOIL)).toEqual([SOIL_POWERS]);
    expect(powersOf(FARGO_PARK)).toEqual([PARK_POWERS]);
    // Unsized boards of a type with no default get no power row.
    expect(powersOf(WEST_FARGO_PARK)).toEqual([[]]);
    expect(powersOf(DIVIDE_AMBULANCE)).toEqual([[]]);
  });

  it('terms start as the law says', () => {
    // 61-24.5-08: county and city directors "assume office on the first Monday in July following
    // their election", which is in June.
    const directors = entriesOf('southwest-water-authority');
    expect(directors).toHaveLength(14);
    for (const entry of directors) {
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 7,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 0,
      });
      expect(entry.term_start?.citation, entry.key).toBe('N.D.C.C. § 61-24.5-08');
    }
    const adams = directors.find((e) => e.key === 'southwest-water-authority-adams-director');
    expect(adams?.term_start?.quote).toBe(
      'Members of the board of directors elected from a county must be elected at the primary election and assume office on the first Monday in July following their election.',
    );
    if (adams?.term_start) {
      expect(termStartDate(adams.term_start.value, 2026)).toBe('2026-07-06');
      expect(termStartDate(adams.term_start.value, 2028)).toBe('2028-07-03');
    }
    // 40-49-05(1): "The term of office of a commissioner begins on the first day of July."
    const [fargo] = entriesOf('park-district');
    expect(fargo?.term_start?.source_url).toBe(`${CENCODE}t40c49.pdf`);
    if (fargo?.term_start) {
      expect(termStartDate(fargo.term_start.value, 2026)).toBe('2026-07-01');
    }
    // N.D.C.C. § 44-01-03: state and district officers qualify and enter office on January 1.
    const [supervisors] = entriesOf('soil-conservation-district');
    expect(supervisors?.term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    expect(supervisors?.term_start?.citation).toBe('N.D.C.C. § 44-01-03');
    const [garrison] = entriesOf('garrison-diversion-conservancy-district');
    expect(garrison?.term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    if (garrison?.term_start) {
      expect(termStartDate(garrison.term_start.value, 2026)).toBe('2027-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // 61-24.5-04 (an amount the board sets, "not to exceed the amount per day provided members of
    // the legislative management"), 4.1-20-18(5) (at least seventy-five dollars a day, at most the
    // legislators' rate) and 40-49-10 (the amount the board approves in its budget): each board
    // sets its pay, and each ceiling is a daily rate set by another statute, not a figure. Every
    // office's pay is not known yet and writes no maximum.
    for (const key of [SOUTHWEST_WATER, CASS_SOIL, FARGO_PARK]) {
      for (const office of officesOf(merged, key)) {
        expect(
          [
            office.pay_kind,
            office.pay_amount_cents,
            office.pay_period,
            office.pay_max_cents,
            office.pay_max_period,
          ],
          office.title,
        ).toEqual([null, null, null, null, null]);
      }
    }
    for (const blockKey of [
      'southwest-water-authority',
      'soil-conservation-district',
      'park-district',
    ]) {
      for (const entry of entriesOf(blockKey)) {
        const expectedPay = entry.key === 'park-district-board' ? null : { local: true };
        expect(entry.pay, entry.key).toEqual(expectedPay);
        expect(entry.pay_range, entry.key).toBeNull();
      }
    }
  });
});
