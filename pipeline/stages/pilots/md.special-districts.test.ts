// Maryland's special-district fragment checked alone and expanded in process over saved special
// districts (one or two per block, and three that no block classifies) with the family's own rules
// part, before the folder is the state (D-950). Every expected value below is worked by hand from
// the fragment and the saved listing rows; the test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdSpecialDistrictsPart } from '@citizenrun/rules/states/md/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'md',
  'special-districts',
);

// One or two saved units per block of the fragment.
const SINEPUXENT = 'census:211350'; // 51 - DRAINAGE (Worcester)
const GOODWILL_TAX_DITCH = 'census:192651'; // 88 - SOIL AND WATER CONSERVATION (Worcester)
const LOWER_TAYLORVILLE = 'census:195532'; // 51 - DRAINAGE (Worcester)
const WORCESTER_SOIL = 'census:149465'; // 88 - SOIL AND WATER CONSERVATION
const WICOMICO_SOIL = 'census:149453'; // 51 - DRAINAGE
const FRIENDSHIP_HEIGHTS = 'census:128082'; // 99 - OTHER MULTI-FUNCTION DISTRICTS (Montgomery)
const DRUMMOND = 'census:201894'; // 99 - OTHER MULTI-FUNCTION DISTRICTS (Montgomery)
const ROCKVILLE_HOUSING = 'census:149432'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT
const NORTHEAST_WASTE = 'census:106019'; // 81 - SOLID WASTE MANAGEMENT (Baltimore City)
// And three that no block classifies.
const OAKMONT = 'census:106034'; // 89 - OTHER SINGLE FUNCTION DISTRICTS (Montgomery)
const NASSAWANGO_DITCH = 'census:128095'; // 51 - DRAINAGE (Worcester)
const EASTERN_SHORE_LIBRARY = 'census:192650'; // 52 - LIBRARIES (Wicomico)

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(mdSpecialDistrictsPart.schedules);
  const trackSets = new Set(mdSpecialDistrictsPart.trackSets);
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
    state: 'MD',
    holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
    parts: [mdSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'md-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'md.yaml');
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

function elections(jurisdictionKey: string): [string, string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string, string | null] => [
      o.title,
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Maryland special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MD' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...mdSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...mdSpecialDistrictsPart.trackSets,
    ]);
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b): [string, boolean, number] => [
        b.key,
        b.elected.value,
        b.offices.length,
      ]),
    ).toEqual([
      ['public-drainage-association', false, 0],
      ['public-watershed-association', false, 0],
      ['soil-conservation-district', false, 0],
      ['village-of-friendship-heights', true, 1],
      ['village-of-drummond', true, 1],
      ['housing-authority', false, 0],
      ['northeast-maryland-waste-disposal-authority', false, 0],
    ]);
  });

  it('each saved unit expands to its offices: a landowner-elected district gets none', () => {
    // Local Gov't 26-302(c)(1) and 25-302(c): the landowners elect the managers or directors. Both
    // blocks are `elected: false`, so neither a drainage association, a tax ditch nor a watershed
    // association gets an office or a placeholder, whichever listing function it carries.
    expect(offices(SINEPUXENT)).toEqual([]);
    expect(offices(GOODWILL_TAX_DITCH)).toEqual([]);
    expect(offices(LOWER_TAYLORVILLE)).toEqual([]);
  });

  it('each saved unit expands to its offices: an appointed board gets none', () => {
    // Agric. 8-302(c): soil conservation district supervisors are appointed (Wicomico's district is
    // listed under drainage, Worcester's under soil and water); Hous. & Cmty. Dev. 12-302(a): the
    // chief elected official appoints a housing authority's commissioners; Nat. Res. 3-903(b): the
    // Governor appoints the waste authority's members.
    expect(offices(WORCESTER_SOIL)).toEqual([]);
    expect(offices(WICOMICO_SOIL)).toEqual([]);
    expect(offices(ROCKVILLE_HOUSING)).toEqual([]);
    expect(offices(NORTHEAST_WASTE)).toEqual([]);
  });

  it('a special taxing district of each elected block gets its board', () => {
    // Montgomery County Code 66-4(a): seven members; 65-5: three committeemen. Neither district has
    // its own geometry, so each board stands on its county approximation.
    expect(offices(FRIENDSHIP_HEIGHTS)).toEqual([
      [
        'Friendship Heights Village Council',
        'special-district-other',
        7,
        false,
        `county_approx:${FRIENDSHIP_HEIGHTS}`,
      ],
    ]);
    expect(offices(DRUMMOND)).toEqual([
      [
        "Drummond Citizens' Committee",
        'special-district-other',
        3,
        false,
        `county_approx:${DRUMMOND}`,
      ],
    ]);
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(OAKMONT)).toEqual(placeholder(OAKMONT, 'Oakmont Special Taxing District'));
    expect(offices(NASSAWANGO_DITCH)).toEqual(placeholder(NASSAWANGO_DITCH, 'Nassawango Ditch'));
    expect(offices(EASTERN_SHORE_LIBRARY)).toEqual(
      placeholder(EASTERN_SHORE_LIBRARY, 'Eastern Shore Regional Library'),
    );
  });

  it('elections follow the schedules', () => {
    // From 2026-01-15, the elections of 2025 to 2028: Friendship Heights on the second Monday in May
    // of odd years (2025-05-12, 2027-05-10); Drummond on the first Monday in May of each year
    // (2025-05-05, 2026-05-04, 2027-05-03, 2028-05-01). One general election each, with no party.
    expect(elections(FRIENDSHIP_HEIGHTS)).toEqual(ELECTIONS_FRIENDSHIP_HEIGHTS);
    expect(elections(DRUMMOND)).toEqual(ELECTIONS_DRUMMOND);
    for (const key of [
      SINEPUXENT,
      GOODWILL_TAX_DITCH,
      LOWER_TAYLORVILLE,
      WORCESTER_SOIL,
      WICOMICO_SOIL,
      ROCKVILLE_HOUSING,
      NORTHEAST_WASTE,
      OAKMONT,
      NASSAWANGO_DITCH,
      EASTERN_SHORE_LIBRARY,
    ]) {
      expect(elections(key), key).toEqual([]);
    }
  });
});

const ELECTIONS_FRIENDSHIP_HEIGHTS: [string, string, string, string | null][] = [
  ['Friendship Heights Village Council', '2025-05-12', 'general', null],
  ['Friendship Heights Village Council', '2027-05-10', 'general', null],
];
const ELECTIONS_DRUMMOND: [string, string, string, string | null][] = [
  ["Drummond Citizens' Committee", '2025-05-05', 'general', null],
  ["Drummond Citizens' Committee", '2026-05-04', 'general', null],
  ["Drummond Citizens' Committee", '2027-05-03', 'general', null],
  ["Drummond Citizens' Committee", '2028-05-01', 'general', null],
];
