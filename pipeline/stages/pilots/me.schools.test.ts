// Maine's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Kennebec, Lincoln, Penobscot and Washington counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meSchoolsPart } from '@citizenrun/rules/states/me/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'schools');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'sad-board-of-directors',
  'rsu-board-of-directors',
  'csd-school-committee',
  'csd-board-of-trustees',
  'school-committee',
]);

const SAD_11 = 'census:179722'; // School Administrative District 11 (Kennebec)
const RSU_02 = 'census:224164'; // Regional School Unit 02 (Kennebec)
const BOOTHBAY = 'census:179727'; // Boothbay-Boothbay Harbor Community School District (Lincoln), level 03
const EAST_RANGE = 'census:116762'; // East Range Community School District (Washington), level 01
const AUGUSTA = 'census:160270'; // Augusta (Kennebec), a dependent school system of a city
const WINTHROP = 'census:201871'; // Winthrop (Kennebec), a dependent school system of a town
const BARING = 'census:160318'; // Baring Plantation (Washington), level 06, non-operating
const INDIAN_TOWNSHIP = 'census:105968'; // Indian Township (Kennebec listing address), level 01
const REGION_4 = 'census:179732'; // Region 4 Vocational School (Penobscot), level 05

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRules): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const holidays = (year: number) => ({ state: 'ME', year, holidays: federalHolidays(year) });

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'me-schools-'));
  const templatePath = join(scratch, 'me.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'ME', holidays, parts: [meSchoolsPart] });
  const rules = composeStateRules({
    state: 'ME',
    holidays,
    parts: [meSchoolsPart, stubbedSectionsPart(fragment.template, own)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

type FragmentOffices = {
  government_types: readonly { key: string; offices: readonly OfficeEntry[] }[];
};

describe('ME school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'ME' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(new Set(meSchoolsPart.schedules));
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set(meSchoolsPart.trackSets));
    // Every board is sized by its own unit's apportionment, vote or charter (20-A M.R.S. 1251(1),
    // 1471(1), 1651(2)(C), 2303, 2301): each is a placeholder entry, with no count written.
    expect(offices.map((o) => [o.key, o.placeholder, o.seats.count, o.body_size])).toEqual([
      ['sad-board-of-directors', true, null, null],
      ['rsu-board-of-directors', true, null, null],
      ['csd-school-committee', true, null, null],
      ['csd-board-of-trustees', true, null, null],
      ['school-committee', true, null, null],
    ]);
  });

  it('no statewide education office is written', async () => {
    // The State Board of Education is appointed by the Governor (20-A M.R.S. 401(1)), the
    // commissioner too (20-A M.R.S. 251(1)): the fragment carries no statewide key.
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<
      string,
      unknown
    >;
    expect(Object.keys(mine).sort()).toEqual(['government_types', 'schema_version', 'state']);
    expect(fragment.stubbed).toContain('statewide');
  });

  it('each saved unit expands to its offices', () => {
    // Administrative districts and regional school units: the board of directors' placeholder.
    expect(own(SAD_11)).toEqual([
      ['school-board', 'School Administrative District 11 Board of Directors', 1, true],
    ]);
    expect(own(RSU_02)).toEqual([
      ['school-board', 'Regional School Unit 02 Board of Directors', 1, true],
    ]);
    // A community school district of kindergarten to grade 12 elects its school committee
    // directly (20-A M.R.S. 1653(1)(B)); another's committee is chosen by the towns' committees
    // (1653(1)(A)) and only its trustees are elected (1651(1)(B)).
    expect(own(BOOTHBAY)).toEqual([
      [
        'school-board',
        'Boothbay-Boothbay Harbor Community School District School Committee',
        1,
        true,
      ],
    ]);
    expect(own(EAST_RANGE)).toEqual([
      ['school-board', 'East Range Community School District Board of Trustees', 1, true],
    ]);
    // A city's, a town's and a plantation's own school system: the school committee's placeholder.
    expect(own(AUGUSTA)).toEqual([['school-board', 'Augusta School Committee', 1, true]]);
    expect(own(WINTHROP)).toEqual([['school-board', 'Winthrop School Committee', 1, true]]);
    expect(own(BARING)).toEqual([['school-board', 'Baring Plantation School Committee', 1, true]]);
    // A tribal school system matches no entry of its elected type: the unit's placeholder office of
    // PIPE-expand step 3 (family record).
    expect(own(INDIAN_TOWNSHIP)).toEqual([['school-board', 'Indian Township', 1, true]]);
    // A career and technical education region's cooperative board is appointed by the member
    // school boards (20-A M.R.S. 8452(5)): no office.
    expect(officesOf(run, REGION_4)).toEqual([]);
  });

  it('a placeholder board carries no act-on value', () => {
    const augusta = run.expand.offices.find((o) => o.title === 'Augusta School Committee');
    expect(augusta).toBeDefined();
    expect(augusta?.body_size).toBeNull();
    expect(augusta?.term_years).toBeNull();
    expect(augusta?.partisan).toBeNull();
    expect(augusta?.pay_annual_cents).toBeNull();
  });

  it('elections follow the schedules', () => {
    // Every board is elected at its member municipalities' annual meetings or municipal elections,
    // on dates each sets: no election is computed (D-330).
    const keys = [SAD_11, RSU_02, BOOTHBAY, EAST_RANGE, AUGUSTA, WINTHROP, BARING, INDIAN_TOWNSHIP];
    const offices = keys.flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(8);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });
});
