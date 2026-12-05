// Ohio's school and education boards fragment (D-950, D-951): checked alone, its entries from the
// single file compared with that file, and expanded over saved units of Cuyahoga, Erie, Mercer and
// Ottawa counties with the state's own module. Every expected value below is written by hand from
// the fragment, the saved units and the cited sections, never computed by the code under test.
// Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'schools.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'schools');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'board-of-education',
  'city-board-of-education',
  'edison-local-board-of-education',
  'non-operating-board-of-education',
]);

const COLDWATER = 'census:182023'; // 03, Coldwater Exempted Village School District (Mercer)
const CELINA = 'census:203572'; // 03, Celina City School District (Mercer)
const EDISON = 'census:118084'; // 03, Edison Local (formerly Berlin-Milan) School District (Erie)
const MIDDLE_BASS = 'census:182046'; // 06, Middle Bass Local School District (Ottawa)
const POLARIS = 'census:181913'; // 05, Polaris Cc (Cuyahoga), a joint vocational school district
const TRI_C = 'census:181915'; // 04, Cuyahoga Community College (Cuyahoga)
const CLEVELAND = 'census:187019'; // 03, Cleveland Municipal School District (Cuyahoga)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which Ohio's module does not export: answered with no contests and no tracks,
 * so the stubbed offices add no election to the ones asserted here.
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

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'oh-schools-'));
  const templatePath = join(scratch, 'oh.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'OH',
    holidays: (year) => ohBaseRules.holidays(year),
    parts: [stubbedSectionsPart(fragment.template, ohBaseRules)],
    base: ohBaseRules,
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

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

type FragmentTypes = {
  government_types: readonly (GovernmentType | { key: string; offices: OfficeEntry[] })[];
};

describe('OH school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'OH' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml')),
    );
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentTypes;
    // The single file's only school type, with its two boards, moved here.
    const schoolKinds = single.government_types.filter((type) => type.kind === 'school_district');
    expect(schoolKinds.map((type) => type.key)).toEqual(['school-district']);
    const before = schoolKinds[0];
    const after = mine.government_types.find((type) => type.key === 'school-district') as
      GovernmentType | undefined;
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    if (before === undefined || after === undefined) {
      return;
    }
    // Every value of the type but its offices is copied as it was.
    expect({ ...after, offices: [] }).toEqual({ ...before, offices: [] });
    expect(after.offices.slice(0, 2).map((o) => o.key)).toEqual(before.offices.map((o) => o.key));
    // Each moved board keeps every value the single file wrote; only the values the file left
    // empty are filled: partisan (R.C. 3505.04), pay set by the board (R.C. 3313.12) and, for the
    // five-member boards, residency (R.C. 3313.01).
    before.offices.forEach((office, i) => {
      const moved = after.offices[i];
      expect(office.partisan).toBeNull();
      expect(office.pay).toBeNull();
      expect(office.eligibility).toEqual([]);
      expect({ ...moved, partisan: null, pay: null, eligibility: [] }).toEqual(office);
      expect(moved?.partisan?.value).toBe(false);
      expect(moved?.partisan?.citation).toBe('R.C. 3505.04');
      expect(moved?.pay).toEqual({ local: true });
    });
    expect(after.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['residency', 'R.C. 3313.01'],
    ]);
    expect(after.offices[1]?.eligibility).toEqual([]);
    // No other entry of the single file has an office type of this family.
    const schoolTypes = new Set([
      'school-board',
      'community-college-board',
      'state-education-board',
      'school-superintendent',
      'university-regent',
    ]);
    expect(
      templateOfficeEntries(single)
        .filter(({ entry }) => schoolTypes.has(entry.office_type))
        .map(({ entry }) => entry.key),
    ).toEqual(['board-of-education', 'city-board-of-education']);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(
      expect.arrayContaining([
        ['school-district', true],
        ['non-operating-school-district', true],
        ['joint-vocational-school-district', false],
        ['community-college-district', false],
      ]),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Local and exempted village boards: five members elected at large (R.C. 3313.01).
    expect(own(COLDWATER)).toEqual([
      ['school-board', 'Coldwater Exempted Village School District Board of Education', 5, false],
    ]);
    // A local district whose name carries its former name: its own entry, the same five members.
    expect(own(EDISON)).toEqual([
      [
        'school-board',
        'Edison Local (formerly Berlin-Milan) School District Board of Education',
        5,
        false,
      ],
    ]);
    // A non-operating local district still has its elected board of five (R.C. 3313.01).
    expect(own(MIDDLE_BASS)).toEqual([
      ['school-board', 'Middle Bass Local School District Board of Education', 5, false],
    ]);
    // A city board's size is a range by population (R.C. 3313.02): the board's placeholder.
    expect(own(CELINA)).toEqual([
      ['school-board', 'Celina City School District Board of Education', 1, true],
    ]);
    // Joint vocational boards are appointed by the member boards (R.C. 3311.19(C)(2)), community
    // college trustees by the county commissioners and the governor (R.C. 3354.05(A)): no office.
    expect(officesOf(run, POLARIS)).toEqual([]);
    expect(officesOf(run, TRI_C)).toEqual([]);
    // The municipal district matches no entry of its elected type: the unit's placeholder office
    // of PIPE-expand step 3 (its board is appointed by the mayor, R.C. 3311.71; family record).
    expect(own(CLEVELAND)).toEqual([
      ['school-board', 'Cleveland Municipal School District', 1, true],
    ]);
  });

  it('the boards are nonpartisan, paid as each board resolves, four-year terms', () => {
    const coldwater = officeTitled('Coldwater Exempted Village School District Board of Education');
    expect(coldwater.partisan).toBe(false);
    expect(coldwater.term_years).toBe(4);
    expect(coldwater.body_size).toBe(5);
    expect(coldwater.pay_annual_cents).toBeNull();
    const celina = officeTitled('Celina City School District Board of Education');
    expect(celina.partisan).toBe(false);
    expect(celina.term_years).toBeNull();
    expect(officeTitled('Cleveland Municipal School District').partisan).toBeNull();
  });

  it('no election year is guessed', () => {
    // Four-year terms on the odd-year schedule with no stated stagger (D-923), and the unit's
    // placeholder of PIPE-expand step 3, which has no schedule: no contest.
    for (const title of [
      'Coldwater Exempted Village School District Board of Education',
      'Edison Local (formerly Berlin-Milan) School District Board of Education',
      'Middle Bass Local School District Board of Education',
      'Cleveland Municipal School District',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });

  it('the city board placeholder is elected at each odd-year general', () => {
    // The placeholder entry names `oh_school` and no term, so each odd-numbered year's general of
    // R.C. 3501.01(B) in the window: the first Tuesday after the first Monday in November of 2025,
    // 2027 and 2029.
    const celina = officeTitled('Celina City School District Board of Education');
    expect(electionsOf(run, celina.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
  });
});
