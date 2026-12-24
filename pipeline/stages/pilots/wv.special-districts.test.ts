// West Virginia's special-district fragment checked alone and expanded in process over saved special
// districts with the family's own rules part, before the folder is the state (D-950, D-951). A
// capture keeps at most four counties, so the units are saved in four folders: every conservation
// district, the park district, one unit of each appointed block and two that no block classifies.
// Every expected value below is worked by hand from the fragment, the saved listing rows and the
// part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wvRules } from '@citizenrun/rules/states/wv';
import { wvSpecialDistrictsPart } from '@citizenrun/rules/states/wv/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'special-districts.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'wv',
  'special-districts',
);
const FOLDERS = ['a', 'b', 'c', 'd'] as const;

// Conservation districts, one block each (19-21A-6), in their capture folders.
const CONSERVATION = {
  guyan: 'census:159402',
  capitol: 'census:207383',
  easternPanhandle: 'census:159388',
  greenbrierValley: 'census:207379',
  tygartsValley: 'census:159385',
  southern: 'census:191818',
  potomacValley: 'census:159427',
  westFork: 'census:191819',
  northernPanhandle: 'census:159485',
  western: 'census:159490',
  monongahela: 'census:193023',
  elk: 'census:191824',
  upperOhio: 'census:159561',
  littleKanawha: 'census:159576',
} as const;
const PARK_DISTRICT = 'census:159403';
// One unit of each appointed block.
const APPOINTED = {
  berkeleyWaterPsd: 'census:136426',
  greenbrierPsd2: 'census:114958',
  cullodenPsd: 'census:159401',
  greaterPawPawSanitary: 'census:136456',
  cabellSolidWaste: 'census:159405',
  huntingtonHousing: 'census:187974',
  triStateTransit: 'census:191817',
  cabellLibrary: 'census:213376',
  triStateAirport: 'census:159404',
  hatfieldMccoy: 'census:136468',
} as const;
// Two that no block classifies.
const GREENBRIER_VALLEY_EDC = 'census:159426';
const MARSHALL_SEWERAGE = 'census:207385';

const tmpDirs: string[] = [];
const runs: { readonly run: PilotRun; readonly keys: ReadonlySet<string> }[] = [];

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(wvSpecialDistrictsPart.schedules);
  const trackSets = new Set(wvSpecialDistrictsPart.trackSets);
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
    state: 'WV',
    holidays: (year) => ({ state: 'WV', year, holidays: federalHolidays(year) }),
    parts: [wvSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'wv-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'wv.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  const rules = rulesWithStubs(named);
  for (const folder of FOLDERS) {
    const units = await loadPilotUnits(join(FIXTURES, folder));
    runs.push({
      run: await runPilotExpansion({ templatePath: path, rules, units, today: TODAY, now: NOW }),
      keys: new Set(units.jurisdictions.map((j) => j.source_key)),
    });
  }
}, 120_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function runOf(jurisdictionKey: string): PilotRun {
  const found = runs.find((r) => r.keys.has(jurisdictionKey));
  if (found === undefined) {
    throw new Error(`no saved unit ${jurisdictionKey}`);
  }
  return found.run;
}

function offices(jurisdictionKey: string): Row[] {
  return officesOf(runOf(jurisdictionKey), jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string, string | null][] {
  const run = runOf(jurisdictionKey);
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string, string | null] => [
      o.title,
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

/** The board of a conservation district: one office per county it serves, two seats unless named. */
function supervisors(
  key: string,
  district: string,
  counties: readonly string[],
  seats: Readonly<Record<string, number>> = {},
): Row[] {
  return counties.map((county): Row => [
    `${district} Conservation District Supervisors, ${county} County`,
    'soil-water-conservation-board',
    seats[county] ?? 2,
    false,
    `county_approx:${key}`,
  ]);
}

describe('West Virginia special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'WV' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...wvSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...wvSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const blocks = template.special_districts.map((b): [string, boolean, number] => [
      b.key,
      b.elected.value,
      b.offices.length,
    ]);
    expect(blocks).toEqual([
      ['public-service-district', false, 0],
      ['sanitary-district', false, 0],
      ['capitol-conservation-district', true, 1],
      ['eastern-panhandle-conservation-district', true, 3],
      ['elk-conservation-district', true, 4],
      ['greenbrier-valley-conservation-district', true, 3],
      ['guyan-conservation-district', true, 6],
      ['little-kanawha-conservation-district', true, 5],
      ['monongahela-conservation-district', true, 3],
      ['northern-panhandle-conservation-district', true, 4],
      ['potomac-valley-conservation-district', true, 5],
      ['southern-conservation-district', true, 6],
      ['tygarts-valley-conservation-district', true, 5],
      ['upper-ohio-conservation-district', true, 3],
      ['western-conservation-district', true, 3],
      ['west-fork-conservation-district', true, 4],
      ['greater-huntington-park-and-recreation-district', true, 3],
      ['solid-waste-authority', false, 0],
      ['housing-authority', false, 0],
      ['urban-mass-transportation-authority', false, 0],
      ['public-library-board', false, 0],
      ['airport-authority', false, 0],
      ['hatfield-mccoy-regional-recreation-authority', false, 0],
    ]);
    // 55 counties, each in one district.
    expect(blocks.reduce((sum, [, , n]) => sum + n, 0)).toBe(55 + 3);
  });

  it('a conservation district of each block gets its board', () => {
    // 19-21A-6(a): the voters of each county elect two supervisors; the agency's page gives
    // Berkeley three and Kanawha five. No subdistrict layer: each board stands on the district.
    const c = CONSERVATION;
    expect(offices(c.capitol)).toEqual(
      supervisors(c.capitol, 'Capitol', ['Kanawha'], { Kanawha: 5 }),
    );
    expect(offices(c.easternPanhandle)).toEqual(
      supervisors(c.easternPanhandle, 'Eastern Panhandle', ['Berkeley', 'Jefferson', 'Morgan'], {
        Berkeley: 3,
      }),
    );
    expect(offices(c.elk)).toEqual(
      supervisors(c.elk, 'Elk', ['Braxton', 'Clay', 'Nicholas', 'Webster']),
    );
    expect(offices(c.greenbrierValley)).toEqual(
      supervisors(c.greenbrierValley, 'Greenbrier Valley', ['Greenbrier', 'Monroe', 'Pocahontas']),
    );
    expect(offices(c.guyan)).toEqual(
      supervisors(c.guyan, 'Guyan', ['Boone', 'Cabell', 'Lincoln', 'Logan', 'Mingo', 'Wayne']),
    );
    expect(offices(c.littleKanawha)).toEqual(
      supervisors(c.littleKanawha, 'Little Kanawha', [
        'Calhoun',
        'Ritchie',
        'Roane',
        'Wirt',
        'Wood',
      ]),
    );
    expect(offices(c.monongahela)).toEqual(
      supervisors(c.monongahela, 'Monongahela', ['Marion', 'Monongalia', 'Preston']),
    );
    expect(offices(c.northernPanhandle)).toEqual(
      supervisors(c.northernPanhandle, 'Northern Panhandle', [
        'Brooke',
        'Hancock',
        'Marshall',
        'Ohio',
      ]),
    );
    expect(offices(c.potomacValley)).toEqual(
      supervisors(c.potomacValley, 'Potomac Valley', [
        'Grant',
        'Hampshire',
        'Hardy',
        'Mineral',
        'Pendleton',
      ]),
    );
    expect(offices(c.southern)).toEqual(
      supervisors(c.southern, 'Southern', [
        'Fayette',
        'McDowell',
        'Mercer',
        'Raleigh',
        'Summers',
        'Wyoming',
      ]),
    );
    expect(offices(c.tygartsValley)).toEqual(
      supervisors(c.tygartsValley, 'Tygarts Valley', [
        'Barbour',
        'Randolph',
        'Taylor',
        'Tucker',
        'Upshur',
      ]),
    );
    expect(offices(c.upperOhio)).toEqual(
      supervisors(c.upperOhio, 'Upper Ohio', ['Pleasants', 'Tyler', 'Wetzel']),
    );
    expect(offices(c.western)).toEqual(
      supervisors(c.western, 'Western', ['Jackson', 'Mason', 'Putnam']),
    );
    expect(offices(c.westFork)).toEqual(
      supervisors(c.westFork, 'West Fork', ['Doddridge', 'Gilmer', 'Harrison', 'Lewis']),
    );
  });

  it('the park district has three classes of three commissioners', () => {
    // 1925 Acts ch. 26, § 2(b)(1)(H) to (J), as amended in 2022.
    expect(offices(PARK_DISTRICT)).toEqual(
      [2022, 2024, 2026].map((year): Row => [
        `Greater Huntington Park and Recreation District Commissioners, ${String(year)} class`,
        'special-district-other',
        3,
        false,
        `county_approx:${PARK_DISTRICT}`,
      ]),
    );
  });

  it('an appointed district gets no office', () => {
    // Public service boards (16-13A-3), sanitary trustees (16-12-2), solid waste directors
    // (22C-4-3), housing commissioners (16-15-3), transit (8-27-5), library (10-1-5) and airport
    // (8-29-4) boards and the Hatfield-McCoy board (20-14-3) are all appointed.
    for (const key of Object.values(APPOINTED)) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // No enabling act was identified for these two, so no block classifies them.
    expect(offices(GREENBRIER_VALLEY_EDC)).toEqual([
      [
        'Greenbrier Valley Economic Development Corporation',
        'special-district-other',
        1,
        true,
        `county_approx:${GREENBRIER_VALLEY_EDC}`,
      ],
    ]);
    expect(offices(MARSHALL_SEWERAGE)).toEqual([
      [
        'Marshall County Sewerage District',
        'special-district-other',
        1,
        true,
        `county_approx:${MARSHALL_SEWERAGE}`,
      ],
    ]);
    expect(elections(GREENBRIER_VALLEY_EDC)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 16 November 2026 to 1,095 days after it. A county's two
    // supervisors are elected one at each primary (groups 2024 and 2026, every four years): the
    // seat of 12 May 2026 and the seat of 9 May 2028. Berkeley's and Kanawha's seats have no
    // groups, so their years read "not known yet" (D-923). The park classes are elected every six
    // years from 2022, 2024 and 2026: 9 May 2028 and 12 May 2026; the 2024 class's next, 2030, is
    // outside the window.
    expect(elections(CONSERVATION.monongahela)).toEqual(
      ['Marion', 'Monongalia', 'Preston'].flatMap((county) => [
        [
          `Monongahela Conservation District Supervisors, ${county} County`,
          '2026-05-12',
          'general',
          null,
        ],
        [
          `Monongahela Conservation District Supervisors, ${county} County`,
          '2028-05-09',
          'general',
          null,
        ],
      ]),
    );
    expect(elections(CONSERVATION.capitol)).toEqual([]);
    expect(elections(CONSERVATION.easternPanhandle).map(([title, date]) => [title, date])).toEqual(
      ['Jefferson', 'Morgan'].flatMap((county) => [
        [`Eastern Panhandle Conservation District Supervisors, ${county} County`, '2026-05-12'],
        [`Eastern Panhandle Conservation District Supervisors, ${county} County`, '2028-05-09'],
      ]),
    );
    expect(elections(PARK_DISTRICT)).toEqual([
      [
        'Greater Huntington Park and Recreation District Commissioners, 2022 class',
        '2028-05-09',
        'general',
        null,
      ],
      [
        'Greater Huntington Park and Recreation District Commissioners, 2024 class',
        '2030-05-14',
        'general',
        null,
      ],
      [
        'Greater Huntington Park and Recreation District Commissioners, 2026 class',
        '2026-05-12',
        'general',
        null,
      ],
      [
        'Greater Huntington Park and Recreation District Commissioners, 2026 class',
        '2032-05-11',
        'general',
        null,
      ],
    ]);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/wv), expanded with the
// registered West Virginia module over this family's saved units of folder a (Berkeley, Cabell,
// Greenbrier and Kanawha counties). Every expected value is written by hand from the fragment's
// cited statutes.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wv');
const CODE = 'https://code.wvlegislature.gov/';
const PARK_ACT_2011 =
  'https://www.wvlegislature.gov/Bill_Status/bills_text.cfm?billdoc=HB3004%20SUB%20ENR.htm&yr=2011&sesstype=RS&i=3004';
const PARK_ACT_2022 =
  'https://www.wvlegislature.gov/Bill_Status/bills_text.cfm?billdoc=HB4301+ENR.htm&yr=2022&sesstype=RS&i=4301';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

const SUPERVISOR_POWERS: readonly PowerRow[] = [
  [
    'public-employee-bargaining',
    2,
    'The supervisors may, with the approval of the State Conservation Committee, employ a secretary, technical experts and any other officers, agents and employees, permanent and temporary, either with or without compensation, as they may require and shall determine their qualifications, duties and compensation, if any.',
    `${CODE}19-21A-7/`,
  ],
  [
    'soil-water-conservation',
    3,
    'To carry out preventive and control measures within the district, including, but not limited to, engineering operations, methods of cultivation, the growing of vegetation, changes in use of land; drainage, irrigation, and other agricultural water management operations, or for the control and abatement of nonpoint sources of water pollution',
    `${CODE}19-21A-8/`,
  ],
];

const PARK_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'Annually levy on each $100 of the assessed valuation of the property taxable in the Park District, within the corporate boundaries of the City of Huntington according to the last assessment for state and county purposes, as follows: (A) On Class I property, 1.5¢; on Class II property, 3¢; on Class IV property, 6¢. The Park Board may levy a lesser amount, in which case the above levies shall be reduced proportionately.',
    PARK_ACT_2011,
  ],
  [
    'public-employee-bargaining',
    3,
    'Employ persons as, in its opinion, may be necessary for the establishment, construction, improvement, extension, development, maintenance, operation or management of the property under its control, at wages, salaries or fees as it considers proper, and the Park Board shall have full control of all employees;',
    PARK_ACT_2011,
  ],
];

type PayRow = [string | null, number | null, string | null, number | null, string | null];

describe('West Virginia statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: wvRules,
      units: await loadPilotUnits(join(FIXTURES, 'a')),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function powersOf(jurisdictionKey: string): PowerRow[][] {
    return officesOf(merged, jurisdictionKey).map((office) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
    );
  }

  function payOf(jurisdictionKey: string): PayRow[] {
    return officesOf(merged, jurisdictionKey).map((office): PayRow => [
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_max_cents,
      office.pay_max_period,
    ]);
  }

  function entriesOf(blockKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    return block?.offices ?? [];
  }

  it('statute powers carry their quotes', () => {
    // 19-21A-8(3) and 19-21A-7(d): the supervisors' list replaces the type's default, which it
    // carries (soil-water-conservation, 3) now with its quote; hiring needs the State Conservation
    // Committee's approval, so it is shared (2). Capitol serves Kanawha alone, Guyan six counties.
    const c = CONSERVATION;
    expect(powersOf(c.capitol)).toEqual([SUPERVISOR_POWERS]);
    expect(powersOf(c.guyan)).toEqual([1, 2, 3, 4, 5, 6].map(() => SUPERVISOR_POWERS));
    expect(powersOf(c.easternPanhandle)).toEqual([1, 2, 3].map(() => SUPERVISOR_POWERS));
    expect(powersOf(c.greenbrierValley)).toEqual([1, 2, 3].map(() => SUPERVISOR_POWERS));
    // 1925 Acts ch. 26, §§ 6(b)(10) and 7(a)(5), as reenacted in 2011: special-district-other has
    // no default, so these rows are the commissioners' only powers.
    expect(powersOf(PARK_DISTRICT)).toEqual([1, 2, 3].map(() => PARK_POWERS));
    // A placeholder of a type with no default gets no power row.
    expect(powersOf(GREENBRIER_VALLEY_EDC)).toEqual([[]]);
  });

  it('terms start as the law says', () => {
    // 19-21A-6(b): supervisors' terms "begin on July 1, next following the primary election at
    // which they were elected", the May primary of the same year.
    const supervisors = entriesOf('guyan-conservation-district');
    expect(supervisors).toHaveLength(6);
    for (const entry of supervisors) {
      expect(entry.term_start, entry.key).toEqual({
        value: { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
        source_url: `${CODE}19-21A-6/`,
        quote:
          'The provisions of §3-1-1 et seq. of this code apply to the election of supervisors, and the terms of such members shall begin on July 1, next following the primary election at which they were elected',
        citation: 'W. Va. Code § 19-21A-6(b)',
      });
    }
    const [first] = supervisors;
    if (first?.term_start) {
      expect(termStartDate(first.term_start.value, 2026)).toBe('2026-07-01');
      expect(termStartDate(first.term_start.value, 2028)).toBe('2028-07-01');
    }
    // The park district's act (as reenacted in 2011 and amended in 2022) fixes six-year terms
    // but no day a term begins.
    const park = entriesOf('greater-huntington-park-and-recreation-district');
    expect(park).toHaveLength(3);
    for (const entry of park) {
      expect(entry.term_start, entry.key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // 1925 Acts ch. 26, § 2(d), as amended in 2022: "Commissioners may receive no compensation".
    expect(payOf(PARK_DISTRICT)).toEqual(
      [1, 2, 3].map((): PayRow => ['none', 0, 'year', null, null]),
    );
    for (const entry of entriesOf('greater-huntington-park-and-recreation-district')) {
      expect(entry.pay, entry.key).toMatchObject({ kind: 'none', source_url: PARK_ACT_2022 });
    }
    // 19-21A-7(c): a per diem "of not more than $150 nor less than $30", its rate set by the state
    // committee, not the board. No statute amount, so the supervisors' pay is not known yet, and no
    // West Virginia statute pay file holds the per-day maximum, so no maximum column is written.
    expect(payOf(CONSERVATION.capitol)).toEqual([[null, null, null, null, null]]);
    expect(payOf(CONSERVATION.guyan)).toEqual(
      [1, 2, 3, 4, 5, 6].map((): PayRow => [null, null, null, null, null]),
    );
    for (const entry of entriesOf('guyan-conservation-district')) {
      expect(entry.pay, entry.key).toBeNull();
    }
  });
});
