// California's school and education boards fragment (D-950, D-951): checked alone, its entries
// from the single file compared with that file, and expanded over saved units of Colusa, Fresno
// and Kern counties with the state's own module. Every expected value below is written by hand from
// the fragment, the saved units and the published 2026 primary calendar, never computed by the code
// under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'schools.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'schools');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

/** The government types this family moved out of the single file, by key. */
const MOVED_TYPES = ['school-district', 'elementary-school-district', 'community-college-district'];
/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'school-board-member',
  'community-college-board-member',
  'county-board-of-education-member',
  'county-superintendent-of-schools',
  'superintendent-of-public-instruction',
]);

const COLUSA = 'census:100617';
const KERN = 'census:189634';
const COLUSA_UNIFIED = 'census:123674';
const KERN_HIGH = 'census:202955';
const ARVIN_UNION = 'census:115836';
const BEARDSLEY = 'census:178195';
const KERN_COLLEGE = 'census:210031';
const ALVINA = 'census:178156';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which California's module does not export: answered with no contests and no
 * tracks, so the stubbed offices add no election to the ones asserted here.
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
  scratch = await mkdtemp(join(tmpdir(), 'ca-schools-'));
  const templatePath = join(scratch, 'ca.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'CA',
    holidays: (year) => caRules.holidays(year),
    parts: [stubbedSectionsPart(fragment.template, caRules)],
    base: caBaseRules,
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

function dates(slug: string): readonly string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

describe('CA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      {
        state: 'CA',
      },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'ca.yaml')),
    );
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly (GovernmentType | { key: string; offices: OfficeEntry[] })[];
    };
    for (const key of MOVED_TYPES) {
      const before = single.government_types.find((type) => type.key === key);
      const after = mine.government_types.find((type) => type.key === key);
      expect(before, key).toBeDefined();
      expect(after, key).toBeDefined();
      if (before === undefined || after === undefined) {
        continue;
      }
      // Every value the single file wrote is copied as it was; this family appends offices only.
      expect({ ...after, offices: after.offices.slice(0, before.offices.length) }, key).toEqual(
        before,
      );
    }
    // No other entry of the single file belongs to this family.
    const schoolKinds = single.government_types.filter((type) => type.kind === 'school_district');
    expect(schoolKinds.map((type) => type.key)).toEqual(MOVED_TYPES);
    const schoolTypes = new Set([
      'school-board',
      'community-college-board',
      'state-education-board',
    ]);
    expect(
      templateOfficeEntries(single)
        .filter(({ entry }) => schoolTypes.has(entry.office_type))
        .map(({ entry }) => entry.key),
    ).toEqual(['school-board-member']);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('government_types:county');
    expect(fragment.stubbed).not.toContain('statewide');
  });

  it('each saved unit expands to its offices', () => {
    // A unified and a high school district: five members at large (Educ. Code § 35012(a)).
    expect(own(COLUSA_UNIFIED)).toEqual([
      ['school-board', 'Colusa Unified School District Governing Board Member', 5, false],
    ]);
    expect(own(KERN_HIGH)).toEqual([
      ['school-board', 'Kern High School District Governing Board Member', 5, false],
    ]);
    // Elementary districts: three, or five under § 5018, so no count; the unit's placeholder.
    expect(own(ARVIN_UNION)).toEqual([['school-board', 'Arvin Union School District', 1, true]]);
    expect(own(BEARDSLEY)).toEqual([
      ['school-board', 'Beardsley Elementary School District', 1, true],
    ]);
    // A community college district: five or seven members (§ 72023), so the board's placeholder.
    expect(own(KERN_COLLEGE)).toEqual([
      [
        'community-college-board',
        'Kern Community College District Governing Board Member',
        1,
        true,
      ],
    ]);
    // A non-operating district matches no type: the unit's placeholder.
    expect(own(ALVINA)).toEqual([['school-board', 'Alvina Elementary School District', 1, true]]);
    // Each county's board of education: five or seven members (§ 1000), so the board's placeholder;
    // and its superintendent of schools where the county elects one (Cal. Const. art. IX, § 3; 53
    // of the 58 counties, all but Los Angeles, Sacramento, San Diego, Santa Clara and San
    // Francisco, per the Humboldt County Office of Education): the superintendent's placeholder.
    expect(own(COLUSA)).toEqual([
      ['school-board', 'Colusa County Board of Education Member', 1, true],
      ['school-superintendent', 'Colusa County Superintendent of Schools', 1, true],
    ]);
    expect(own(KERN)).toEqual([
      ['school-board', 'Kern County Board of Education Member', 1, true],
      ['school-superintendent', 'Kern County Superintendent of Schools', 1, true],
    ]);
    // The Superintendent of Public Instruction, elected statewide (Cal. Const. art. IX, § 2).
    expect(own('state:CA')).toEqual([
      ['state-education-board', 'Superintendent of Public Instruction', 1, false],
    ]);
  });

  it('the superintendent is elected at the gubernatorial primary and general', () => {
    const spi = officeTitled('Superintendent of Public Instruction');
    // The window runs from 2025-10-27 to 2029-11-30; elected with the Governor (art. IX, § 2),
    // stagger group A from 2026 every four years.
    expect(dates(spi.slug)).toEqual(['2026-06-02 primary', '2026-11-03 general']);
    expect(spi.partisan).toBe(false);
    expect(spi.term_years).toBe(4);
    expect(spi.term_limit_terms).toBe(2);
    expect(spi.pay_annual_cents).toBe(21_361_700);
    const primary = electionsOf(run, spi.slug).find((e) => e.kind === 'primary');
    // packages/rules/src/__fixtures__/ca/2026-primary.fixtures.ts: 2/9/26 to 3/6/26 (E-113 to
    // E-88), no later than 5:00 p.m.; write-ins 4/6/26 to 5/19/26.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['nonpartisan', '2026-02-09', '2026-03-06', '17:00'],
      ['write_in', '2026-04-06', '2026-05-19', null],
    ]);
  });

  it('board placeholders have no election until a source gives their years', () => {
    // Four-year terms on a two-year cycle with no stagger (D-923), and the placeholders' bodies with
    // no stated term: no contest.
    for (const title of [
      'Colusa Unified School District Governing Board Member',
      'Kern Community College District Governing Board Member',
      'Colusa County Board of Education Member',
    ]) {
      expect(dates(officeTitled(title).slug), title).toEqual([]);
    }
  });

  it("the county superintendent's placeholder is elected at the gubernatorial primary and general", () => {
    // Elected "at each gubernatorial election" where the county's voters chose election (Cal.
    // Const. art. IX, § 3), on ca_county_primary (Elections Code § 1300(b)(1), (2)); a placeholder
    // entry keeps its schedule (PIPE-expand step 2), so its elections are generated.
    const superintendent = officeTitled('Colusa County Superintendent of Schools');
    expect(superintendent.placeholder).toBe(true);
    expect(superintendent.partisan).toBe(false);
    expect(dates(superintendent.slug)).toEqual(['2026-06-02 primary', '2026-11-03 general']);
  });

  it('no county that appoints its superintendent gets the office', () => {
    // Appointed in Los Angeles (by the Board of Supervisors) and in San Diego, Sacramento and Santa
    // Clara (by the county board of education); San Francisco has no county unit.
    const entry = fragment.template.government_types
      .filter((t) => t.key === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'county-superintendent-of-schools');
    const pattern = new RegExp(entry?.applies_to?.name_pattern ?? '$^', 'i');
    for (const name of [
      'Los Angeles County',
      'Sacramento County',
      'San Diego County',
      'Santa Clara County',
    ]) {
      expect(pattern.test(name), name).toBe(false);
    }
    for (const name of ['Colusa County', 'Kern County', 'Santa Cruz County', 'San Benito County']) {
      expect(pattern.test(name), name).toBe(true);
    }
  });
});
