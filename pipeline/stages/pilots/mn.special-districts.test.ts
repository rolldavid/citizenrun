// Minnesota's special-district fragment checked alone and expanded in process over saved special
// districts (one per block of the fragment, the two kinds of supervisor entry, and one that no block
// classifies) with the family's own rules part, before the folder is the state (D-950, D-951).
// Every expected value below is worked by hand from the fragment, the saved listing rows and the
// part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mnSpecialDistrictsPart } from '@citizenrun/rules/states/mn/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'mn',
  'special-districts',
);

// One saved unit per block of the fragment, and one that no block classifies.
const ANOKA_SWCD = 'census:206679';
const NORTH_ST_LOUIS_SWCD = 'census:192674';
const THREE_RIVERS = 'census:190617';
const CENTENNIAL_FIRE = 'census:239862';
const COON_CREEK_WATERSHED = 'census:149825';
const LOWER_RUM_RIVER_WMO = 'census:218779';
const ANOKA_HRA = 'census:204791';
const ANOKA_FAMILY_COUNCIL = 'census:220931';
const CCLNS_JOINT_POWERS = 'census:220906';
const ARROWHEAD_LIBRARY = 'census:212742';
const ST_LOUIS_LAKE_RAILROAD = 'census:138705';
const MUNICIPAL_POWER_AGENCY = 'census:224880';
const MOSQUITO_CONTROL = 'census:107257';
const COOK_ORR_HEALTHCARE = 'census:204802';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...mnSpecialDistrictsPart.schedules, ...mnSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'MN',
    holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
    parts: [mnSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'mn-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'mn.yaml');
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

describe('Minnesota special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MN' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names only the part ids, and the part has no id the fragment leaves unnamed', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const offices = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(offices.map((o) => o.schedule));
    const trackSets = new Set(offices.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...mnSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...mnSpecialDistrictsPart.trackSets].sort());
  });

  it('the blocks come in their order', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', false],
      ['watershed-district', false],
      ['watershed-management-organization', false],
      ['soil-water-conservation-district', true],
      ['three-rivers-park-district', true],
      ['housing-and-redevelopment-authority', false],
      ['family-services-collaborative', false],
      ['joint-powers-board', false],
      ['regional-library-system', false],
      ['regional-railroad-authority', false],
      ['municipal-power-agency', false],
      ['metropolitan-mosquito-control-district', false],
    ]);
  });

  it('a district of each block gets its board', () => {
    // 103C.315, subd. 1: five supervisors; 103C.311, subd. 2: metropolitan districts elect them by
    // numbered supervisor district, the others at large.
    expect(offices(ANOKA_SWCD)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Anoka County Soil and Water Conservation District Supervisor, District ${String(n)}`,
        'soil-water-conservation-board',
        1,
        false,
        `parent_fallback:${ANOKA_SWCD}:district-${String(n)}`,
      ]),
    );
    expect(offices(NORTH_ST_LOUIS_SWCD)).toEqual([
      [
        'North St Louis Soil and Water Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${NORTH_ST_LOUIS_SWCD}`,
      ],
    ]);
    // 383B.68, subd. 3: five commissioners, one from each district.
    expect(offices(THREE_RIVERS)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Three Rivers Park District Commissioner, District ${String(n)}`,
        'special-district-other',
        1,
        false,
        `parent_fallback:${THREE_RIVERS}:district-${String(n)}`,
      ]),
    );
  });

  it('a district whose board is appointed gets no office', () => {
    for (const key of [
      CENTENNIAL_FIRE,
      COON_CREEK_WATERSHED,
      LOWER_RUM_RIVER_WMO,
      ANOKA_HRA,
      ANOKA_FAMILY_COUNCIL,
      CCLNS_JOINT_POWERS,
      ARROWHEAD_LIBRARY,
      ST_LOUIS_LAKE_RAILROAD,
      MUNICIPAL_POWER_AGENCY,
      MOSQUITO_CONTROL,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(COOK_ORR_HEALTHCARE)).toEqual([
      [
        'Cook-orr Healthcare District',
        'special-district-other',
        1,
        true,
        `county_approx:${COOK_ORR_HEALTHCARE}`,
      ],
    ]);
    expect(elections(COOK_ORR_HEALTHCARE)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Today 16 November 2026: the window runs from 12 October 2025 to 15 November 2029. The odd
    // districts are elected in 2026 (years ending in 2, 6 and 0), the even ones in 2028 (2, 4, 8);
    // the state primary is the second Tuesday in August, the general the first Tuesday after the
    // first Monday in November.
    expect(elections(THREE_RIVERS)).toEqual([
      ['Three Rivers Park District Commissioner, District 1', '2026-08-11', 'primary', null],
      ['Three Rivers Park District Commissioner, District 1', '2026-11-03', 'general', null],
      ['Three Rivers Park District Commissioner, District 2', '2028-08-08', 'primary', null],
      ['Three Rivers Park District Commissioner, District 2', '2028-11-07', 'general', null],
      ['Three Rivers Park District Commissioner, District 3', '2026-08-11', 'primary', null],
      ['Three Rivers Park District Commissioner, District 3', '2026-11-03', 'general', null],
      ['Three Rivers Park District Commissioner, District 4', '2028-08-08', 'primary', null],
      ['Three Rivers Park District Commissioner, District 4', '2028-11-07', 'general', null],
      ['Three Rivers Park District Commissioner, District 5', '2026-08-11', 'primary', null],
      ['Three Rivers Park District Commissioner, District 5', '2026-11-03', 'general', null],
    ]);
  });

  it('supervisors elected every two years for four-year terms with no group have no known years', () => {
    // Supervisors serve four years and are elected at every even-year general election; no source
    // says which seats are up when, so no year is guessed (the seats' years read not known yet).
    expect(elections(ANOKA_SWCD)).toEqual([]);
    expect(elections(NORTH_ST_LOUIS_SWCD)).toEqual([]);
  });
});
