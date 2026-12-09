// Georgia's special-district fragment checked alone and expanded in process over saved special
// districts (two of the soil and water conservation districts written county by county, one one-
// county and one Columbia County district whose elected seats no source counts, and five that no
// block classifies) with the family's own rules part, before the folder is the state (D-950).
// Every expected value below is worked by hand from the fragment and the saved listing rows; the
// test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { gaSpecialDistrictsPart } from '@citizenrun/rules/states/ga/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ga',
  'special-districts',
);

// One saved unit of each kind of block of the fragment.
const ALTAMAHA = 'census:144715'; // 88 - SOIL AND WATER CONSERVATION, five counties
const FLINT_RIVER = 'census:144790'; // 99 - OTHER MULTI-FUNCTION DISTRICTS, nine counties
const DEKALB_SWCD = 'census:124561'; // 88, a one-county district
const COLUMBIA_SWCD = 'census:144774'; // 97 - NATURAL RESOURCES AND WATER SUPPLY, one county
// And five that no block classifies, one of them inactive.
const DEKALB_HOSPITAL = 'census:144785'; // 40 - HOSPITALS
const DEKALB_HOUSING = 'census:102282'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT
const ASSEMBLY_CID = 'census:249081'; // 99, a community improvement district
const SOUTHEAST_DEVELOPMENT = 'census:198334'; // 99, a regional development authority
const SOUTHWEST_JDA = 'census:198375'; // 99, inactive in the listing

const ALTAMAHA_COUNTIES = ['Appling', 'Bacon', 'Coffee', 'Jeff Davis', 'Telfair'];
const FLINT_RIVER_COUNTIES = [
  'Baker',
  'Calhoun',
  'Decatur',
  'Dougherty',
  'Early',
  'Grady',
  'Miller',
  'Mitchell',
  'Seminole',
];

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(gaSpecialDistrictsPart.schedules);
  const trackSets = new Set(gaSpecialDistrictsPart.trackSets);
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
    state: 'GA',
    holidays: (year) => ({ state: 'GA', year, holidays: federalHolidays(year) }),
    parts: [gaSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ga-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ga.yaml');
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
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => a[0].localeCompare(b[0]));
}

function supervisors(key: string, name: string, counties: readonly string[]): Row[] {
  return counties.map((county): Row => [
    `${name} Supervisor, ${county} County`,
    'soil-water-conservation-board',
    1,
    false,
    `county_approx:${key}`,
  ]);
}

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Georgia special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'GA' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...gaSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...gaSpecialDistrictsPart.trackSets,
    ]);
    // Twenty-two districts of three or more counties, one elected supervisor per county, and the
    // one- and two-county districts in one block with no office.
    expect(template.special_districts).toHaveLength(23);
    expect(entries).toHaveLength(139);
    expect(template.special_districts.every((b) => b.elected.value)).toBe(true);
    expect(template.special_districts.at(-1)?.offices).toEqual([]);
    for (const entry of entries) {
      expect(entry.office_type).toBe('soil-water-conservation-board');
      expect(entry.seats.count?.value).toBe(1);
      expect(entry.term_years?.value).toBe(4);
      expect(entry.partisan?.value).toBe(false);
      expect(entry.elected_in_part?.value).toBe(true);
      expect(entry.stagger).toEqual([]);
    }
  });

  it('each saved unit expands to its offices: a district written county by county', () => {
    expect(offices(ALTAMAHA)).toEqual(
      supervisors(ALTAMAHA, 'Altamaha Soil and Water Conservation District', ALTAMAHA_COUNTIES),
    );
    expect(offices(FLINT_RIVER)).toEqual(
      supervisors(
        FLINT_RIVER,
        'Flint River Soil and Water Conservation District',
        FLINT_RIVER_COUNTIES,
      ),
    );
    // Elected in part at each even-year election (D-993 item 1): no seat count is up yet.
    for (const office of [...officesOf(run, ALTAMAHA), ...officesOf(run, FLINT_RIVER)]) {
      expect(office.seats_up_next, office.title).toBeNull();
    }
  });

  it('a one-county district whose elected seats no source counts gets a placeholder', () => {
    expect(offices(DEKALB_SWCD)).toEqual(
      placeholder(DEKALB_SWCD, 'Dekalb County Soil and Water Conservation District'),
    );
    expect(offices(COLUMBIA_SWCD)).toEqual(
      placeholder(COLUMBIA_SWCD, 'Columbia County Conservation District'),
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(DEKALB_HOSPITAL)).toEqual(
      placeholder(DEKALB_HOSPITAL, 'Dekalb County Hospital Authority'),
    );
    expect(offices(DEKALB_HOUSING)).toEqual(
      placeholder(DEKALB_HOUSING, 'Dekalb County Housing Authority'),
    );
    expect(offices(ASSEMBLY_CID)).toEqual(
      placeholder(ASSEMBLY_CID, 'Assembly Community Improvement District'),
    );
    expect(offices(SOUTHEAST_DEVELOPMENT)).toEqual(
      placeholder(SOUTHEAST_DEVELOPMENT, 'Southeast Georgia Regional Development Authority'),
    );
    // An inactive unit is skipped.
    expect(offices(SOUTHWEST_JDA)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // From 2026-01-15, the window runs back 400 days (to 2024-12-11) and ahead 1,095 days (to
    // 2029-01-14): the November elections of 2026 and 2028.
    for (const office of [...officesOf(run, ALTAMAHA), ...officesOf(run, FLINT_RIVER)]) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    for (const key of [
      DEKALB_SWCD,
      COLUMBIA_SWCD,
      DEKALB_HOSPITAL,
      DEKALB_HOUSING,
      ASSEMBLY_CID,
      SOUTHEAST_DEVELOPMENT,
    ]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });

  it('the petition track of the 2026 election', () => {
    const [office] = officesOf(run, FLINT_RIVER);
    const [election] = electionsOf(run, office?.slug ?? '');
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(
      tracks.map((t) => [t.track, t.closes_on, t.closes_time, t.petition_due, t.signatures]),
    ).toEqual([['nonpartisan', '2026-03-06', '12:00', '2026-03-06', 25]]);
  });
});
