// Nebraska's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and four no block classifies) with the family's own rules part, before
// the folder is the state (D-950, D-951). Every expected value below is worked by hand from the
// fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neSpecialDistrictsPart } from '@citizenrun/rules/states/ne/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ne',
  'special-districts',
);

// One saved unit per block of the fragment (two for the airport block, one per office entry).
const GOTHENBURG_FIRE = 'census:130431';
const OMAHA_MUD = 'census:206815';
const LANCASTER_RURAL_WATER = 'census:151799';
const THIRTY_MILE_IRRIGATION = 'census:247714';
const GOTHENBURG_HOSPITAL = 'census:151558';
const LANCASTER_HOSPITAL_AUTHORITY = 'census:221737';
const DOUGLAS_SID_520 = 'census:221257';
const LINCOLN_HOUSING = 'census:151795';
const OMAHA_AIRPORT = 'census:151613';
const LINCOLN_AIRPORT = 'census:190845';
const HALL_COUNTY_AIRPORT = 'census:190842';
const DAWSON_DRAINAGE_1 = 'census:108600';
const HIDDEN_VALLEY_ROAD = 'census:251637';
// And four that no block classifies.
const PAPIO_MISSOURI_NRD = 'census:151677';
const OMAHA_PUBLIC_POWER = 'census:130443';
const LEXINGTON_HEALTH_CENTER = 'census:190832';
const MAULTON_CEMETERY = 'census:151610';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(neSpecialDistrictsPart.schedules);
  const trackSets = new Set(neSpecialDistrictsPart.trackSets);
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
    state: 'NE',
    holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
    parts: [neSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ne-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ne.yaml');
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

describe('Nebraska special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NE' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...neSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...neSpecialDistrictsPart.trackSets].sort());
  });

  it('each saved unit expands to its offices', () => {
    expect(offices(GOTHENBURG_FIRE)).toEqual([
      [
        'Gothenburg Fire Protection District 4 Board of Directors',
        'fire-district-board',
        5,
        false,
        `county_approx:${GOTHENBURG_FIRE}`,
      ],
    ]);
    // 32-540(2): seven numbered election subdivisions, one director each; no subdivision layer is
    // loaded, so each district stands on the utilities district's own area.
    expect(offices(OMAHA_MUD)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n): Row => [
        `Omaha Metropolitan Utilities District Board of Directors, District ${String(n)}`,
        'water-district-board',
        1,
        false,
        `parent_fallback:${OMAHA_MUD}:district-${String(n)}`,
      ]),
    );
    expect(offices(GOTHENBURG_HOSPITAL)).toEqual([
      [
        'Gothenburg Hospital District Board of Directors',
        'hospital-district-board',
        5,
        false,
        `county_approx:${GOTHENBURG_HOSPITAL}`,
      ],
    ]);
    // 32-548 for a county authority, 32-547 for a city's: five members each.
    expect(offices(HALL_COUNTY_AIRPORT)).toEqual([
      [
        'Hall County Airport Authority Board',
        'special-district-other',
        5,
        false,
        `county_approx:${HALL_COUNTY_AIRPORT}`,
      ],
    ]);
    expect(offices(LINCOLN_AIRPORT)).toEqual([
      [
        'Lincoln Airport Authority Board',
        'special-district-other',
        5,
        false,
        `county_approx:${LINCOLN_AIRPORT}`,
      ],
    ]);
    expect(offices(HIDDEN_VALLEY_ROAD)).toEqual([
      [
        'Hidden Valley Road Improvement District Board of Trustees',
        'special-district-other',
        3,
        false,
        `county_approx:${HIDDEN_VALLEY_ROAD}`,
      ],
    ]);
  });

  it('a landowner or appointed district gets no office and no placeholder', () => {
    // Landowners or members vote (46-1016, 46-102, 31-735, 31-306 and 31-407), or the board is
    // appointed (23-3586, 71-1594, 3-502(4)).
    for (const key of [
      LANCASTER_RURAL_WATER,
      THIRTY_MILE_IRRIGATION,
      DOUGLAS_SID_520,
      DAWSON_DRAINAGE_1,
      LANCASTER_HOSPITAL_AUTHORITY,
      LINCOLN_HOUSING,
      OMAHA_AIRPORT,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // Natural resources and public power districts size their boards themselves (2-3213, 70-604),
    // a cemetery district has three or five trustees (12-913), and a health center's act is not
    // named: no block, so the placeholder office with no election.
    expect(
      [PAPIO_MISSOURI_NRD, OMAHA_PUBLIC_POWER, LEXINGTON_HEALTH_CENTER, MAULTON_CEMETERY].map(
        (key) => offices(key),
      ),
    ).toEqual([
      [
        [
          'Papio-missouri River Natural Resources District',
          'special-district-other',
          1,
          true,
          `county_approx:${PAPIO_MISSOURI_NRD}`,
        ],
      ],
      [
        [
          'Omaha Public Power District',
          'special-district-other',
          1,
          true,
          `county_approx:${OMAHA_PUBLIC_POWER}`,
        ],
      ],
      [
        [
          'Lexington Regional Health Center',
          'special-district-other',
          1,
          true,
          `county_approx:${LEXINGTON_HEALTH_CENTER}`,
        ],
      ],
      [
        [
          'Maulton Cemetery District',
          'special-district-other',
          1,
          true,
          `county_approx:${MAULTON_CEMETERY}`,
        ],
      ],
    ]);
    for (const key of [PAPIO_MISSOURI_NRD, OMAHA_PUBLIC_POWER]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules: no year is known for a staggered board', () => {
    // Each board elects part of its seats at every election of its schedule, and no source gives
    // a district's groups (D-923): the hospital district (4-year terms, a contest at every
    // statewide primary), the utilities district (6-year terms, a primary and a general every
    // even year), the county airport authority (6 years) and the road improvement district
    // (6 years, a September election every odd year). The fire protection district's annual
    // meeting and the city airport authority's city election give no statewide date at all.
    for (const key of [
      GOTHENBURG_FIRE,
      OMAHA_MUD,
      GOTHENBURG_HOSPITAL,
      HALL_COUNTY_AIRPORT,
      LINCOLN_AIRPORT,
      HIDDEN_VALLEY_ROAD,
    ]) {
      expect(elections(key), key).toEqual([]);
    }
    expect(run.expand.elections.length).toBe(0);
  });
});
