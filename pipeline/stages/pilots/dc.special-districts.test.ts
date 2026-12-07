// The District of Columbia's special-district fragment checked alone and expanded in process over
// the District's one special district (the listing holds no other) with the family's own rules
// part, before the folder is the state (D-950). Every expected value below is worked by hand from
// the fragment and the saved listing row; the test asserts on this family's unit only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcSpecialDistrictsPart } from '@citizenrun/rules/states/dc/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'dc',
  'special-districts',
);

// The listing's one special district of the District: 94 - PUBLIC MASS TRANSIT UTILITY.
const WMATA = 'census:144431';

const tmpDirs: string[] = [];
let run: PilotRun;
let units: PilotUnits;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(dcSpecialDistrictsPart.schedules);
  const trackSets = new Set(dcSpecialDistrictsPart.trackSets);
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
    state: 'DC',
    holidays: (year) => ({ state: 'DC', year, holidays: federalHolidays(year) }),
    parts: [dcSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'dc-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'dc.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('District of Columbia special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'DC' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...dcSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...dcSpecialDistrictsPart.trackSets,
    ]);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.classifier.function_names,
        b.classifier.name_patterns,
      ]),
    ).toEqual([['transit-authority', false, ['94 - PUBLIC MASS TRANSIT UTILITY'], []]]);
  });

  it('each saved unit expands to its offices: the appointed transit board gets none', () => {
    // Compact Art. III, § 5(a): the District's two Directors are appointed "by the Council of the
    // District of Columbia", the others by the Virginia and Maryland commissions and the federal
    // Secretary of Transportation. The block is `elected: false`, so the unit gets no office and no
    // placeholder.
    expect(
      units.listing.map((row) => [`census:${row.pid6}`, row.tab, row.function_name, row.active]),
    ).toEqual([[WMATA, 'Special District', '94 - PUBLIC MASS TRANSIT UTILITY', true]]);
    expect(officesOf(run, WMATA)).toEqual([]);
  });

  it('elections follow the schedules: no special district has a contest', () => {
    expect(
      officesOf(run, WMATA).flatMap((o) => electionsOf(run, o.slug)),
      WMATA,
    ).toEqual([]);
    const districtKeys = new Set(
      run.expand.officeRefs
        .filter((ref) => ref.jurisdiction_kind === 'special_district')
        .map((ref) => ref.slug),
    );
    expect(run.expand.offices.filter((o) => districtKeys.has(o.slug))).toEqual([]);
  });
});
