// Tennessee's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and four that no block classifies) with the family's own rules part,
// before the folder is the state (D-950). Every expected value below is worked by hand from the
// fragment and the saved listing rows; the test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import { tnSpecialDistrictsPart } from '@citizenrun/rules/states/tn/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'tn',
  'special-districts',
);

// One saved unit per block of the fragment.
const INDIAN_CREEK_WATERSHED = 'census:134961'; // 63 - FLOOD CONTROL
const BLOUNT_SOIL = 'census:156841'; // 88 - SOIL AND WATER CONSERVATION
const STEWART_SOIL = 'census:157067'; // 99 - OTHER MULTI-FUNCTION DISTRICTS
const CHEATHAM_RAILROAD = 'census:156856'; // 03 - MISCELLANEOUS COMMERCIAL ACTIVITIES
// And four that no block classifies.
const BLOUNT_FIRE = 'census:218156'; // 24 - LOCAL FIRE PROTECTION
const TUCKALEECHEE_UTILITY = 'census:156842'; // 91 - WATER SUPPLY UTILITY
const NORTH_STEWART_UTILITY = 'census:157069'; // 91 - WATER SUPPLY UTILITY
const MARYVILLE_HOUSING = 'census:205419'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(tnSpecialDistrictsPart.schedules);
  const trackSets = new Set(tnSpecialDistrictsPart.trackSets);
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
    state: 'TN',
    holidays: (year) => ({ state: 'TN', year, holidays: federalHolidays(year) }),
    parts: [tnSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'tn-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'tn.yaml');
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

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Tennessee special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'TN' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...tnSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...tnSpecialDistrictsPart.trackSets,
    ]);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['watershed-district', false],
      ['soil-and-water-conservation-district', false],
      ['soil-and-water-conservation-district-other-function', false],
      ['railroad-authority', false],
    ]);
  });

  it('each saved unit expands to its offices: a landowner-elected district gets none', () => {
    // 43-14-214(b)(5): "Only landowners within the district are eligible to vote in the
    // election." Both blocks are `elected: false`, so neither soil conservation district gets an
    // office or a placeholder, whichever listing function it carries.
    expect(offices(BLOUNT_SOIL)).toEqual([]);
    expect(offices(STEWART_SOIL)).toEqual([]);
  });

  it('each saved unit expands to its offices: an appointed board gets none', () => {
    // 69-6-122(d)(2)(A): watershed district directors are "appointed or reappointed" as the
    // board's bylaws provide; 7-56-203(a)(2)(A): a railroad authority's board is the member
    // governments' mayors and members "selected by the governing body" of each. Both blocks are
    // `elected: false`, so neither unit gets an office or a placeholder.
    expect(offices(INDIAN_CREEK_WATERSHED)).toEqual([]);
    expect(offices(CHEATHAM_RAILROAD)).toEqual([]);
  });

  it('a utility district follows its selection rule', () => {
    // 7-82-307 leaves each excepted district its own method of filling its board (appointment by
    // the county mayor, or another method the district keeps), so no block is written for the
    // kind and each utility district is a placeholder (P5 item 5, the charter rule).
    expect(offices(TUCKALEECHEE_UTILITY)).toEqual(
      placeholder(TUCKALEECHEE_UTILITY, 'Tuckaleechee Utility District'),
    );
    expect(offices(NORTH_STEWART_UTILITY)).toEqual(
      placeholder(NORTH_STEWART_UTILITY, 'North Stewart Utility District'),
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(BLOUNT_FIRE)).toEqual(
      placeholder(BLOUNT_FIRE, 'Blount County Fire Protection District'),
    );
    expect(offices(MARYVILLE_HOUSING)).toEqual(
      placeholder(MARYVILLE_HOUSING, 'Maryville Housing Authority'),
    );
  });

  it('elections follow the schedules: no special district has a contest', () => {
    for (const key of [
      INDIAN_CREEK_WATERSHED,
      BLOUNT_SOIL,
      STEWART_SOIL,
      CHEATHAM_RAILROAD,
      BLOUNT_FIRE,
      TUCKALEECHEE_UTILITY,
      NORTH_STEWART_UTILITY,
      MARYVILLE_HOUSING,
    ]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
    // The stubbed sections' party offices sit on the state's units, not on a special district.
    const districtKeys = new Set(
      run.expand.officeRefs
        .filter((ref) => ref.jurisdiction_kind === 'special_district')
        .map((ref) => ref.slug),
    );
    expect(run.expand.offices.filter((o) => districtKeys.has(o.slug) && !o.placeholder)).toEqual(
      [],
    );
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/tn), expanded with the
// registered Tennessee module over this family's saved units. Tennessee's voters elect no
// special-district board (every block is `elected: false`, and every other kind is a placeholder),
// so the pass writes no power, term start, pay or maximum for this family. Cases for powers, term
// starts and pay have no subject here; this case pins that nothing is written in their place.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'tn');

describe('Tennessee statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: tnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('no special-district board is elected, so no statute power, term start or pay is written', () => {
    const blocks = merged.template.template.special_districts;
    expect(blocks.map((b) => [b.key, b.elected.value, b.offices.length])).toEqual([
      ['watershed-district', false, 0],
      ['soil-and-water-conservation-district', false, 0],
      ['soil-and-water-conservation-district-other-function', false, 0],
      ['railroad-authority', false, 0],
    ]);
    // The four unclassified units are placeholders of special-district-other, a type with no
    // national default: no power row, and every pay and maximum column not known yet.
    const placeholders = [
      BLOUNT_FIRE,
      TUCKALEECHEE_UTILITY,
      NORTH_STEWART_UTILITY,
      MARYVILLE_HOUSING,
    ].flatMap((key) => officesOf(merged, key));
    expect(placeholders.map((o) => [o.office_type_id, o.placeholder])).toEqual(
      Array.from({ length: 4 }, () => ['special-district-other', true]),
    );
    const slugs = new Set(placeholders.map((o) => o.slug));
    expect(merged.expand.officePowers.filter((p) => slugs.has(p.office_key))).toEqual([]);
    for (const office of placeholders) {
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        office.title,
      ).toEqual([null, null, null, null, null]);
    }
    // The appointed and landowner-elected districts expand to no office at all.
    for (const key of [INDIAN_CREEK_WATERSHED, BLOUNT_SOIL, STEWART_SOIL, CHEATHAM_RAILROAD]) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });
});
