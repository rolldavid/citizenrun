// South Dakota's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and six no block classifies) with the family's own rules part, before
// the folder is the state (D-950, D-951). Every expected value below is worked by hand from the
// fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { sdSpecialDistrictsPart } from '@citizenrun/rules/states/sd/special-districts';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'sd',
  'special-districts',
);

// One saved unit per block of the fragment.
const FALL_RIVER_CONSERVATION = 'census:205396';
const FALL_RIVER_WATER_USERS = 'census:214128';
const ANGOSTURA_IRRIGATION = 'census:156722';
const LAKE_BYRON_WATERSHED = 'census:156677';
const LAKE_PARK_ROAD = 'census:219369';
const BEADLE_RAILROAD = 'census:223518';
const FALL_RIVER_CUSTER_PREDATOR = 'census:195727';
const CUSTER_FALL_RIVER_WASTE = 'census:156727';
// Elected special-district blocks added with verified unit classifications.
const HOT_SPRINGS_RURAL_FIRE = 'census:113194';
const LAKE_MADISON_SANITARY = 'census:156758';
const HOT_SPRINGS_AMBULANCE = 'census:195134';
const LAKE_POINSETT_WATER_PROJECT = 'census:113180';
// And two that no block classifies.
const EAST_DAKOTA_WATER_DEVELOPMENT = 'census:134789';
const HEARTLAND_CONSUMERS_POWER = 'census:156759';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(sdSpecialDistrictsPart.schedules);
  const trackSets = new Set(sdSpecialDistrictsPart.trackSets);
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
    state: 'SD',
    holidays: (year) => ({ state: 'SD', year, holidays: federalHolidays(year) }),
    parts: [sdSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'sd-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'sd.yaml');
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

type Row = [string, string, number, boolean, string];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

describe('South Dakota special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'SD' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...sdSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...sdSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321 and the elected board has five supervisors', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['water-user-district', false],
      ['irrigation-district', false],
      ['watershed-district', false],
      ['conservation-district', true],
      ['road-district', false],
      ['regional-railroad-authority', false],
      ['predator-control-district', false],
      ['regional-recycling-and-waste-management-district', false],
      ['rural-fire-protection-district', true],
      ['sanitary-district', true],
      ['ambulance-or-emergency-services-district', true],
      ['water-project-district', true],
    ]);
    const [supervisors] = template.special_districts[3]?.offices ?? [];
    expect(supervisors?.seats.count?.value).toBe(5);
    expect(supervisors?.term_years?.value).toBe(4);
    expect(supervisors?.partisan?.value).toBe(false);
  });

  it('a district of each block gets its board', () => {
    // 38-8-39: five supervisors at large; no subdistrict layer, so the board stands on the
    // district's own area.
    expect(offices(FALL_RIVER_CONSERVATION)).toEqual([
      [
        'Fall River Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${FALL_RIVER_CONSERVATION}`,
      ],
    ]);
    // Rural fire, ambulance and water project boards have unknown statutory seat counts; sanitary
    // districts elect three trustees at large (SDCL 34A-5-16).
    expect(offices(HOT_SPRINGS_RURAL_FIRE)).toEqual([
      [
        'Hot Springs Rural Fire District Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${HOT_SPRINGS_RURAL_FIRE}`,
      ],
    ]);
    expect(offices(LAKE_MADISON_SANITARY)).toEqual([
      [
        'Lake Madison Sanitary District Board',
        'water-district-board',
        3,
        false,
        `county_approx:${LAKE_MADISON_SANITARY}`,
      ],
    ]);
    expect(offices(HOT_SPRINGS_AMBULANCE)).toEqual([
      [
        'Hot Springs Ambulance Service District Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${HOT_SPRINGS_AMBULANCE}`,
      ],
    ]);
    expect(offices(LAKE_POINSETT_WATER_PROJECT)).toEqual([
      [
        'Lake Poinsett Water Project District Board',
        'soil-water-conservation-board',
        1,
        false,
        `county_approx:${LAKE_POINSETT_WATER_PROJECT}`,
      ],
    ]);
  });

  it('a landowner district gets no office', () => {
    // Landowners, livestock owners or water buyers vote (46A-9-26, 46A-4-2, 46A-14-15.1,
    // 31-12A-1.2, 40-37-8), or member governments choose the board (49-17A-6, 34A-16-3).
    for (const key of [
      FALL_RIVER_WATER_USERS,
      ANGOSTURA_IRRIGATION,
      LAKE_BYRON_WATERSHED,
      LAKE_PARK_ROAD,
      BEADLE_RAILROAD,
      FALL_RIVER_CUSTER_PREDATOR,
      CUSTER_FALL_RIVER_WASTE,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // Water development districts (five, seven or nine by population, 46A-3B-2) and consumers
    // power districts (the number the secretary certifies, 49-36-3) have no block and get the
    // placeholder office.
    const placeholder = (key: string, title: string): Row[] => [
      [title, 'special-district-other', 1, true, `county_approx:${key}`],
    ];
    expect(offices(EAST_DAKOTA_WATER_DEVELOPMENT)).toEqual(
      placeholder(EAST_DAKOTA_WATER_DEVELOPMENT, 'East Dakota Water Development District'),
    );
    expect(offices(HEARTLAND_CONSUMERS_POWER)).toEqual(
      placeholder(HEARTLAND_CONSUMERS_POWER, 'Heartland Consumers Power District'),
    );
  });

  it('elections follow the schedules: no year is known for a fixed-size staggered board', () => {
    // Supervisors (four-year terms) and sanitary trustees (three-year terms) are fixed-size boards
    // on an even-year schedule with no stagger groups, so their election years are unknown.
    // Placeholders have no schedule.
    for (const key of [
      FALL_RIVER_CONSERVATION,
      LAKE_MADISON_SANITARY,
      EAST_DAKOTA_WATER_DEVELOPMENT,
      HEARTLAND_CONSUMERS_POWER,
    ]) {
      expect(elections(key), key).toEqual([]);
    }
    // Unsized boards (seat_count_known: false) on sd_district_general keep each even-year general
    // election in the window.
    for (const key of [
      HOT_SPRINGS_RURAL_FIRE,
      HOT_SPRINGS_AMBULANCE,
      LAKE_POINSETT_WATER_PROJECT,
    ]) {
      expect(elections(key), key).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    expect(run.expand.elections.length).toBe(6);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/sd), expanded with the
// registered South Dakota module over this family's saved units. Every expected value is written by
// hand from the fragment's cited statutes.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sd');
const SDCL = 'https://sdlegislature.gov/api/Statutes/';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

const SUPERVISOR_POWERS: readonly PowerRow[] = [
  [
    'public-employee-bargaining',
    3,
    'The supervisors of a conservation district may employ such agents and employees, permanent and temporary, as they may require, and shall determine their qualifications, duties, and compensation.',
    `${SDCL}38-8-47.html`,
  ],
  [
    'soil-water-conservation',
    3,
    'A conservation district, and the supervisors thereof, shall have the power, in addition to others granted in other sections of this chapter, to carry out soil erosion preventive and control measures and works of improvement for flood prevention or the conservation development, utilization, and disposal of water within the districts on lands owned or controlled by this state or any of its agencies, with the cooperation of the agency administering and having jurisdiction thereof, and on any other lands within the district upon obtaining the consent of the occupier of such lands or the necessary rights or interest in such lands.',
    `${SDCL}38-8-61.html`,
  ],
];

describe('South Dakota statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: sdRules,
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
        .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
    );
  }

  function supervisorsEntry() {
    const block = merged.template.template.special_districts.find(
      (b) => b.key === 'conservation-district',
    );
    return block?.offices.find((o) => o.key === 'conservation-district-supervisors');
  }

  it('statute powers carry their quotes', () => {
    // 38-8-61 and 38-8-47: the supervisors' statute list replaces the type's default, which it
    // carries (soil-water-conservation, 3) now with its quote. The district does not levy: the
    // counties fund it from their general funds (38-8-49.1), so property-tax-levy is not given.
    expect(powersOf(FALL_RIVER_CONSERVATION)).toEqual([SUPERVISOR_POWERS]);
    // fire-district-board and special-district-other have no default power rows; sanitary
    // districts use water-district-board, which inherits its unquoted default power.
    expect(powersOf(HOT_SPRINGS_RURAL_FIRE)).toEqual([[]]);
    expect(powersOf(EAST_DAKOTA_WATER_DEVELOPMENT)).toEqual([[]]);
    expect(powersOf(LAKE_MADISON_SANITARY)).toEqual([[['water-supply-rates', 3, null, null]]]);
  });

  it('terms start as the law says', () => {
    // 38-8-42: four-year terms "commencing the following January first", after the general
    // election at which supervisors are elected (38-8-39).
    const entry = supervisorsEntry();
    expect(entry?.term_start).toEqual({
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: `${SDCL}38-8-42.html`,
      quote:
        'In succeeding elections all supervisors shall be elected for four-year terms commencing the following January first.',
      citation: 'SDCL 38-8-42',
    });
    if (entry?.term_start) {
      expect(termStartDate(entry.term_start.value, 2026)).toBe('2027-01-01');
      expect(termStartDate(entry.term_start.value, 2028)).toBe('2029-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // 38-8-46 lets a supervisor "receive compensation" and states no amount and no cap, so each
    // district's pay is its own: { local: true }, and the office's pay and maximum are not known yet.
    expect(supervisorsEntry()?.pay).toEqual({ local: true });
    const offices = officesOf(merged, FALL_RIVER_CONSERVATION);
    expect(offices).toHaveLength(1);
    for (const office of offices) {
      expect([
        office.pay_kind,
        office.pay_amount_cents,
        office.pay_period,
        office.pay_max_cents,
        office.pay_max_period,
      ]).toEqual([null, null, null, null, null]);
    }
  });
});
