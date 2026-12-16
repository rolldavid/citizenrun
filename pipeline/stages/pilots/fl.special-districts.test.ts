// Florida's special-district fragment checked alone and expanded in process over saved special
// districts of Brevard, Broward and Lee (one per block, a water control district a special act
// elects, a community development district and two that no block classifies) with the family's own
// rules part, before the folder is the state (D-950). Every expected value below is worked by hand
// from the fragment, the saved listing rows and the part; the test asserts on this family's offices
// only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flSpecialDistrictsPart } from '@citizenrun/rules/states/fl/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'fl',
  'special-districts',
);

// One saved unit per block.
const SANIBEL_FIRE = 'census:102059';
const SAN_CARLOS_WATER_CONTROL = 'census:144561';
const BROWARD_SOIL = 'census:144462';
const LEE_MOSQUITO = 'census:183712';
const PORT_MALABAR_RECREATION = 'census:144443';
const LEE_HOUSING = 'census:102061';
const BROWARD_WORKFORCE = 'census:216968';
const LEE_HOUSING_FINANCE = 'census:102060';
const BROWARD_CHILDRENS_COUNCIL = 'census:213960';
// A water control district left out of the landowner block, a community development district
// and two that no block classifies.
const CENTRAL_BROWARD_WATER_CONTROL = 'census:144464';
const PEMBROKE_HARBOR_CDD = 'census:235973';
const NORTH_BROWARD_HOSPITAL = 'census:144448';
const CORAL_SPRINGS_IMPROVEMENT = 'census:189821';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(flSpecialDistrictsPart.schedules);
  const trackSets = new Set(flSpecialDistrictsPart.trackSets);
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
    state: 'FL',
    holidays: (year) => ({ state: 'FL', year, holidays: federalHolidays(year) }),
    parts: [flSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'fl-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'fl.yaml');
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

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

describe('Florida special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'FL' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...flSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...flSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['independent-special-fire-control-district', true],
      ['water-control-district', false],
      ['soil-and-water-conservation-district', true],
      ['mosquito-control-district', true],
      ['mobile-home-park-recreation-district', true],
      ['housing-authority', false],
      ['local-workforce-development-board', false],
      ['housing-finance-authority', false],
      ['childrens-services-council', false],
    ]);
  });

  it('a special district of each block gets its board', () => {
    // s. 191.005(1)(a): a five-member board.
    expect(offices(SANIBEL_FIRE)).toEqual([
      ['Sanibel Island Fire Control District Commissioner', 'fire-district-board', 5, false],
    ]);
    // s. 582.19(1): five supervisors; the Broward district is filed under the multi-function code.
    expect(offices(BROWARD_SOIL)).toEqual([
      [
        'Broward Soil and Water Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
    // s. 388.101(1): three commissioners by default.
    expect(offices(LEE_MOSQUITO)).toEqual([
      ['Lee County Mosquito Control District Commissioner', 'special-district-other', 3, false],
    ]);
    // s. 418.302(1): nine trustees.
    expect(offices(PORT_MALABAR_RECREATION)).toEqual([
      [
        'Port Malabar Holiday Park Mobile Home Recreation District Trustee',
        'special-district-other',
        9,
        false,
      ],
    ]);
  });

  it('a landowner district gets no office', () => {
    // s. 298.11(2): one vote per acre of assessable land.
    expect(offices(SAN_CARLOS_WATER_CONTROL)).toEqual([]);
  });

  it('an appointed district gets no office', () => {
    // ss. 421.05(1), 445.007(1), 159.605(1), 125.901(1)(a).
    for (const key of [
      LEE_HOUSING,
      BROWARD_WORKFORCE,
      LEE_HOUSING_FINANCE,
      BROWARD_CHILDRENS_COUNCIL,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a community development district gets a placeholder', () => {
    // s. 190.006(3): its seats move from landowners to electors by thresholds the listing does not
    // carry, so no block classifies it.
    const [office] = officesOf(run, PEMBROKE_HARBOR_CDD);
    expect(offices(PEMBROKE_HARBOR_CDD)).toEqual([
      ['Pembroke Harbor Community Development Dist', 'special-district-other', 1, true],
    ]);
    expect(office?.term_years).toBeNull();
    expect(office?.partisan).toBeNull();
    expect(office?.pay_annual_cents).toBeNull();
    expect(elections(PEMBROKE_HARBOR_CDD)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    // A Broward water control district its special act elects by the voters, a hospital district
    // whose act was not read, and an improvement district: no block.
    expect(offices(CENTRAL_BROWARD_WATER_CONTROL)).toEqual([
      ['Central Broward Water Control District', 'special-district-other', 1, true],
    ]);
    expect(offices(NORTH_BROWARD_HOSPITAL)).toEqual([
      ['North Broward Hospital District', 'special-district-other', 1, true],
    ]);
    expect(offices(CORAL_SPRINGS_IMPROVEMENT)).toEqual([
      ['Coral Springs Improvement District', 'special-district-other', 1, true],
    ]);
    for (const key of [CENTRAL_BROWARD_WATER_CONTROL, NORTH_BROWARD_HOSPITAL]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // Today 2026-12-14: the window holds 2026's general election and 2028's. The fire and soil
    // boards are elected in part at every general election (ss. 191.005(1)(b)3., 582.18(1)); the
    // mosquito commissioners with the county officers in years that are a multiple of 4
    // (s. 388.101(1), s. 100.041(1)); the trustees on an ordinance date, which gives none.
    expect(elections(SANIBEL_FIRE)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(BROWARD_SOIL)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(LEE_MOSQUITO)).toEqual([['2028-11-07', 'general', null]]);
    expect(elections(PORT_MALABAR_RECREATION)).toEqual([]);
  });

  it('resign-to-run is a cited restriction', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const qualifying = template.special_districts
      .flatMap((b) => b.offices)
      .filter((o) => o.track_set === 'fl_district_qualifying');
    expect(qualifying.map((o) => o.key)).toEqual([
      'fire-control-district-commissioners',
      'soil-water-conservation-district-supervisors',
      'mosquito-control-district-commissioners',
    ]);
    for (const o of qualifying) {
      expect(
        o.job_restrictions.map((r) => [r.kind, r.citation]),
        o.key,
      ).toEqual([['resign_to_run', 's. 99.012(3)(a), F.S.']]);
    }
  });
});
