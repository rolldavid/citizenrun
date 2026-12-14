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
// And six that no block classifies.
const HOT_SPRINGS_RURAL_FIRE = 'census:113194';
const EAST_DAKOTA_WATER_DEVELOPMENT = 'census:134789';
const LAKE_MADISON_SANITARY = 'census:156758';
const HOT_SPRINGS_AMBULANCE = 'census:195134';
const HEARTLAND_CONSUMERS_POWER = 'census:156759';
const LAKE_POINSETT_WATER_PROJECT = 'census:113180';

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
    // Fire (34-31A-13) and ambulance districts (34-11A-12) have "not less than five" directors,
    // sanitary districts three to eleven trustees by order (34A-5-14.1), water development
    // districts five, seven or nine by population (46A-3B-2), water project districts the number
    // their petition names (46A-18-9), and a consumers power district the number its secretary
    // certifies (49-36-3): no default count, so no block and the placeholder office.
    const placeholder = (key: string, title: string): Row[] => [
      [title, 'special-district-other', 1, true, `county_approx:${key}`],
    ];
    expect(offices(HOT_SPRINGS_RURAL_FIRE)).toEqual(
      placeholder(HOT_SPRINGS_RURAL_FIRE, 'Hot Springs Rural Fire District'),
    );
    expect(offices(EAST_DAKOTA_WATER_DEVELOPMENT)).toEqual(
      placeholder(EAST_DAKOTA_WATER_DEVELOPMENT, 'East Dakota Water Development District'),
    );
    expect(offices(LAKE_MADISON_SANITARY)).toEqual(
      placeholder(LAKE_MADISON_SANITARY, 'Lake Madison Sanitary District'),
    );
    expect(offices(HOT_SPRINGS_AMBULANCE)).toEqual(
      placeholder(HOT_SPRINGS_AMBULANCE, 'Hot Springs Ambulance Service District'),
    );
    expect(offices(HEARTLAND_CONSUMERS_POWER)).toEqual(
      placeholder(HEARTLAND_CONSUMERS_POWER, 'Heartland Consumers Power District'),
    );
    // Filed under '88 - SOIL AND WATER CONSERVATION', but not a conservation district by name.
    expect(offices(LAKE_POINSETT_WATER_PROJECT)).toEqual(
      placeholder(LAKE_POINSETT_WATER_PROJECT, 'Lake Poinsett Water Project District'),
    );
  });

  it('elections follow the schedules: no year is known for a staggered board', () => {
    // Supervisors serve four years and part of the board is elected at every general election
    // (38-8-42); no source gives a district's groups, so its years read "not known yet" (D-923).
    // The placeholders have no election.
    for (const key of [
      FALL_RIVER_CONSERVATION,
      HOT_SPRINGS_RURAL_FIRE,
      EAST_DAKOTA_WATER_DEVELOPMENT,
      HEARTLAND_CONSUMERS_POWER,
    ]) {
      expect(elections(key), key).toEqual([]);
    }
    expect(run.expand.elections.length).toBe(0);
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
    // A placeholder of special-district-other, a type with no default, gets no power row.
    expect(powersOf(HOT_SPRINGS_RURAL_FIRE)).toEqual([[]]);
    expect(powersOf(LAKE_MADISON_SANITARY)).toEqual([[]]);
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
