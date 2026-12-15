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
import { ndSpecialDistrictsPart } from '@citizenrun/rules/states/nd/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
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
    // 40-49-05: five or three, as the city decided; West Fargo's count is not read, so the
    // placeholder office.
    expect(offices(WEST_FARGO_PARK)).toEqual([
      ['West Fargo Park District', 'special-district-other', 1, true],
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
    // A rural ambulance service district elects five to ten directors at its annual meeting as its
    // bylaws set (11-28.3-06); the flood diversion authority's act was not read: no block.
    expect(offices(DIVIDE_AMBULANCE)).toEqual([
      ['Divide County Rural Ambulance Service District', 'special-district-other', 1, true],
    ]);
    expect(offices(METRO_FLOOD_DIVERSION)).toEqual([
      ['Metro Flood Diversion Authority', 'special-district-other', 1, true],
    ]);
    for (const key of [DIVIDE_AMBULANCE, METRO_FLOOD_DIVERSION, WEST_FARGO_PARK]) {
      expect(elections(key), key).toEqual([]);
    }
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
      ...SWA_COUNTIES.map((c) =>
        SWA_2002_CYCLE.has(c)
          ? director(`${c} County`, '2026-06-09', 'primary')
          : director(`${c} County`, '2028-06-13', 'primary'),
      ),
      director('City of Dickinson', '2026-06-09', 'general'),
      director('City of Dickinson', '2028-06-13', 'general'),
      director('City of Mandan', '2026-06-09', 'general'),
    ].sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
    expect(elections(SOUTHWEST_WATER)).toEqual(expected);
  });
});
