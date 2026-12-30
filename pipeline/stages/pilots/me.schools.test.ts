// Maine's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Kennebec, Lincoln, Penobscot and Washington counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { meSchoolsPart } from '@citizenrun/rules/states/me/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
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
    expect(
      offices.map((o) => [
        o.key,
        o.placeholder ?? false,
        o.seat_count_known ?? true,
        o.seats.count,
        o.body_size,
      ]),
    ).toEqual([
      ['sad-board-of-directors', false, false, null, null],
      ['rsu-board-of-directors', false, false, null, null],
      ['csd-school-committee', true, true, null, null],
      ['csd-board-of-trustees', true, true, null, null],
      ['school-committee', true, true, null, null],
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
      ['school-board', 'School Administrative District 11 Board of Directors', 1, false],
    ]);
    expect(own(RSU_02)).toEqual([
      ['school-board', 'Regional School Unit 02 Board of Directors', 1, false],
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
    expect(augusta?.partisan).toBe(false);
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

describe('Maine statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of counties 23011, 23015, 23019 and 23029.
  const MERGED = join(repoRoot(), 'data', 'templates', 'me');
  const TITLE_20A = 'https://legislature.maine.gov/statutes/20-A/title20-Asec';
  const BOARD_KEYS = [
    'sad-board-of-directors',
    'rsu-board-of-directors',
    'csd-school-committee',
    'csd-board-of-trustees',
    'school-committee',
  ];
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: meRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'me'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = entries.get(key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** [power, relevance, source_url, citation] of an entry, in the template's order. */
  function listed(key: string) {
    return entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]);
  }

  it('statute powers carry their quotes', () => {
    // A school administrative district's and a regional school unit's directors elect the
    // superintendent (20-A M.R.S. 1051(2)), warrant the voter-approved budget to the member towns'
    // assessors (1310(1), 1489(1)) and set the salary rules teachers are nominated under (13201(1)).
    expect(listed('sad-board-of-directors')).toEqual([
      ['school-governance', 3, `${TITLE_20A}1051.html`, '20-A M.R.S. 1051(2)'],
      ['property-tax-levy', 2, `${TITLE_20A}1310.html`, '20-A M.R.S. 1310(1)'],
      ['public-employee-bargaining', 2, `${TITLE_20A}13201.html`, '20-A M.R.S. 13201(1)'],
    ]);
    expect(listed('rsu-board-of-directors')).toEqual([
      ['school-governance', 3, `${TITLE_20A}1051.html`, '20-A M.R.S. 1051(2)'],
      ['property-tax-levy', 2, `${TITLE_20A}1489.html`, '20-A M.R.S. 1489(1)'],
      ['public-employee-bargaining', 2, `${TITLE_20A}13201.html`, '20-A M.R.S. 13201(1)'],
    ]);
    // A community school district's committee elects the superintendent (1051(6)(C)) and warrants
    // the district's assessments (1703(1)).
    expect(listed('csd-school-committee')).toEqual([
      ['school-governance', 3, `${TITLE_20A}1051.html`, '20-A M.R.S. 1051(6)(C)'],
      ['property-tax-levy', 2, `${TITLE_20A}1703.html`, '20-A M.R.S. 1703(1)'],
      ['public-employee-bargaining', 2, `${TITLE_20A}13201.html`, '20-A M.R.S. 13201(1)'],
    ]);
    // A town's committee raises nothing itself: the town commits the school taxes (2307).
    expect(listed('school-committee')).toEqual([
      ['school-governance', 3, `${TITLE_20A}1051.html`, '20-A M.R.S. 1051(2)'],
      ['public-employee-bargaining', 2, `${TITLE_20A}13201.html`, '20-A M.R.S. 13201(1)'],
    ]);
    // The trustees apportion the committee (1651(2)(C)) and borrow/manage district funds (1702(1)(A)).
    expect(listed('csd-board-of-trustees')).toEqual([
      ['school-governance', 2, `${TITLE_20A}1651.html`, '20-A M.R.S. 1651(2)(C)'],
      ['public-fund-investment', 2, `${TITLE_20A}1702.html`, '20-A M.R.S. 1702(1)(A)'],
    ]);
    expect(entry('sad-board-of-directors').powers[0]?.quote).toBe(
      'The school board shall elect, by majority vote of the full membership, the superintendent.',
    );
    expect(entry('csd-school-committee').powers[0]?.quote).toBe(
      'In a community school district, the district school committee shall elect the superintendent.',
    );
    expect(entry('rsu-board-of-directors').powers[1]?.quote).toContain(
      'the regional school unit board shall issue its warrants to the assessors of each member municipality',
    );
    expect(entry('school-committee').powers[1]?.quote).toBe(
      'The superintendent shall nominate all teachers, subject to such regulations governing salaries and the qualifications of teachers as the school board makes.',
    );
    // The template stage keeps each list with its quotes.
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'rsu-board-of-directors');
    expect(normalised?.powers).toEqual(entry('rsu-board-of-directors').powers);
    // Every board is a placeholder entry, whose office takes no powers (PIPE-expand step 2): the
    // statute's list waits for a unit whose board size a source gives.
    for (const title of [
      'School Administrative District 11 Board of Directors',
      'Regional School Unit 02 Board of Directors',
    ]) {
      const office = mergedOffice(title);
      expect(office.placeholder, title).toBe(false);
      expect(office.seat_count_known, title).toBe(false);
      expect(
        merged.expand.officePowers.filter((p) => p.office_key === office.slug).length,
        title,
      ).toBeGreaterThan(0);
    }
    for (const title of [
      'Boothbay-Boothbay Harbor Community School District School Committee',
      'East Range Community School District Board of Trustees',
      'Augusta School Committee',
      'Winthrop School Committee',
    ]) {
      const office = mergedOffice(title);
      expect(office.placeholder, title).toBe(true);
      expect(
        merged.expand.officePowers.filter((p) => p.office_key === office.slug),
        title,
      ).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 20-A M.R.S. 1003 starts a municipal school committee member immediately on election and oath
    // or on a voter-fixed date up to July 1; regional unit boards stay null.
    const schoolWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'fixed', month: 7, day: 1, year_offset: 0 },
    };
    for (const key of BOARD_KEYS) {
      if (key === 'school-committee') {
        expect(entry(key).term_start?.value, key).toEqual(schoolWindow);
        expect(entry(key).term_start?.citation, key).toBe('20-A M.R.S. 1003');
      } else {
        expect(entry(key).term_start, key).toBeNull();
      }
    }
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .filter((o) => BOARD_KEYS.includes(o.key));
    expect(normalised.map((o) => [o.key, o.term_start?.value ?? null])).toEqual(
      BOARD_KEYS.map((key) => [key, key === 'school-committee' ? schoolWindow : null]),
    );
  });

  it('school and district pay and ceilings', () => {
    // Directors are paid "between $10 and $25 per meeting" at a rate their voters approve (1251(4),
    // 1471(3)); a CSD committee member takes what the member's town authorizes (1652(1)(B)); a town
    // committee serves "without pay, unless otherwise voted by the town" (2306); CSD trustees' pay
    // is likewise local. Each is left to the unit, and no ceiling is stored as pay.
    for (const key of [
      'sad-board-of-directors',
      'rsu-board-of-directors',
      'csd-school-committee',
      'csd-board-of-trustees',
      'school-committee',
    ]) {
      expect(entry(key).pay, key).toEqual({ local: true });
    }
    // A placeholder office takes no pay and no maximum.
    for (const title of [
      'School Administrative District 11 Board of Directors',
      'Regional School Unit 02 Board of Directors',
      'Augusta School Committee',
    ]) {
      const office = mergedOffice(title);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        title,
      ).toEqual([null, null, null, null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // Unit superintendents are elected by their boards (1051(2)), the commissioner is appointed
    // (251(1)), the state board (401(1)) and the community college trustees (12705) are appointed:
    // no entry and no office of these types.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'community-college-board',
      'state-education-board',
    ]);
    expect([...entries.values()].filter((o) => types.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});
