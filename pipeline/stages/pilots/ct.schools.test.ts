// Connecticut's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of the Capitol (09110) and Naugatuck Valley (09140) planning regions with the
// family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { ctSchoolsPart } from '@citizenrun/rules/states/ct/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'schools');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'hartford-board-of-education',
  'waterbury-board-of-education',
  'town-board-of-education',
]);

const HARTFORD = 'census:216840'; // Hartford School District, a city's dependent system
const WEST_HARTFORD = 'census:160248'; // West Hartford School District, a town's dependent system
const ANDOVER = 'census:116079'; // Andover School District, a town's elementary-only system
const WATERBURY = 'census:116063'; // Waterbury School District, a city's dependent system
const REGION_8 = 'census:210140'; // Regional School District 08, a secondary-only regional district

type FragmentOffices = {
  readonly government_types: readonly GovernmentType[];
};

let fragment: FragmentTemplate;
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

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'ct-schools-'));
  const templatePath = join(scratch, 'ct.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'CT', holidays: ctHolidays, parts: [ctSchoolsPart] });
  const rules = composeStateRules({
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctSchoolsPart, stubbedSectionsPart(fragment.template, own)],
  });
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** A unit's offices as [office type, title, seats, placeholder, district key], by title. */
function offices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder, o.district_key] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

/** The template key of each of a unit's offices. */
function keysOf(key: string): readonly (string | null)[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key).map((o) => templateKey.get(o.slug) ?? null);
}

function onlyOffice(key: string) {
  const [office, ...rest] = officesOf(run, key);
  if (office === undefined || rest.length > 0) {
    throw new Error(`expected one office on ${key}`);
  }
  return office;
}

const electionRows = (key: string) =>
  electionsOf(run, onlyOffice(key).slug).map((e) => [e.election_date, e.kind, e.party] as const);

async function mine(): Promise<FragmentOffices> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
}

describe('CT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'CT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const entries = (await mine()).government_types.flatMap((type) => type.offices);
    expect(new Set(entries.map((o) => o.schedule))).toEqual(new Set(ctSchoolsPart.schedules));
    expect(new Set(entries.map((o) => o.track_set))).toEqual(new Set(ctSchoolsPart.trackSets));
    expect(new Set(entries.map((o) => o.key))).toEqual(OWN_KEYS);
    for (const id of [...ctSchoolsPart.schedules, ...ctSchoolsPart.trackSets]) {
      expect(id.startsWith('ct_school_'), id).toBe(true);
    }
  });

  it('one school district type and no statewide education office', async () => {
    // Stage 1 reads a listing UNIT_TYPE only for general-purpose units, so the towns' and cities'
    // systems and the regional districts share one type, told apart by name. The State Board of
    // Education (Conn. Gen. Stat. § 10-1(b)), the Commissioner (§ 10-3a), the Board of Regents for
    // Higher Education (§ 10a-1a) and the Board of Trustees of The University of Connecticut
    // (§ 10a-103) are appointed: no statewide key, no county type.
    const types = (await mine()).government_types;
    expect(
      types.map((t) => [t.key, t.kind, t.unit_type_codes, t.elected.value, t.offices.length]),
    ).toEqual([['school-district', 'school_district', null, true, 3]]);
    const keys = Object.keys(
      parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<string, unknown>,
    ).sort();
    expect(keys).toEqual(['government_types', 'schema_version', 'state']);
    expect(fragment.stubbed).toContain('statewide');
  });

  it("a cited charter city's board takes its own seats", () => {
    // Hartford Charter ch. IX, § 1: nine members, five appointed by the Mayor and four elected.
    expect(offices(HARTFORD)).toEqual([
      ['school-board', 'Hartford Board of Education', 4, false, 'tiger:unsd:0901920'],
    ]);
    expect(keysOf(HARTFORD)).toEqual(['hartford-board-of-education']);
    const office = onlyOffice(HARTFORD);
    // The term is two years for the members elected in 2025 and four from 2027: null.
    expect([office.body_size, office.term_years, office.partisan]).toEqual([9, null, true]);
  });

  it("Waterbury's board is elected in two groups", () => {
    // Waterbury Charter § 8B-1(b): ten members elected at large (the Mayor sits ex officio);
    // § 2B-2(b)(3): Group A from 2007 and Group B from 2009, each for four years.
    expect(offices(WATERBURY)).toEqual([
      ['school-board', 'Waterbury Board of Education', 10, false, 'tiger:unsd:0904830'],
    ]);
    expect(keysOf(WATERBURY)).toEqual(['waterbury-board-of-education']);
    const office = onlyOffice(WATERBURY);
    expect([office.body_size, office.term_years, office.partisan]).toEqual([10, 4, true]);
  });

  it("a town's board gets its placeholder office", () => {
    // §§ 9-203, 9-205, 9-206 and 9-206a let each town fix its board's size: the placeholder entry.
    expect(offices(WEST_HARTFORD)).toEqual([
      [
        'school-board',
        'Board of Education, West Hartford School District',
        1,
        true,
        'tiger:unsd:0904920',
      ],
    ]);
    expect(offices(ANDOVER)).toEqual([
      [
        'school-board',
        'Board of Education, Andover School District',
        1,
        true,
        'tiger:elsd:0900030',
      ],
    ]);
    expect(keysOf(ANDOVER)).toEqual(['town-board-of-education']);
    const office = onlyOffice(WEST_HARTFORD);
    expect([office.body_size, office.term_years, office.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('a regional school district gets a placeholder', () => {
    // § 10-46: each member town elects its members, in the number its regional plan sets and at a
    // town meeting or at its election as its legislative body chooses: no entry, PIPE-expand step 3.
    expect(offices(REGION_8)).toEqual([
      ['school-board', 'Regional School District 08', 1, true, 'tiger:scsd:0903750'],
    ]);
    expect(keysOf(REGION_8)).toEqual([null]);
    expect(electionsOf(run, onlyOffice(REGION_8).slug)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-10 to 2029-12-14. A town's board: the regular municipal
    // elections of 2027 (2 November, primaries on 14 September, moved off the Tuesday after Labor
    // Day) and 2029 (6 November, primaries on 11 September), § 9-164(a) and § 9-423(b).
    const town = [
      ['2027-09-14', 'primary', 'democratic'],
      ['2027-09-14', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
      ['2029-09-11', 'primary', 'democratic'],
      ['2029-09-11', 'primary', 'republican'],
      ['2029-11-06', 'general', null],
    ];
    expect(electionRows(WEST_HARTFORD)).toEqual(town);
    expect(electionRows(ANDOVER)).toEqual(town);
    // Waterbury: every odd year, Group A in 2027 and Group B in 2029 (§ 2B-2(a), (b)(3)).
    expect(electionRows(WATERBURY)).toEqual(town);
    // Hartford: 2027 and every fourth year (ch. III, § 4(b)(1)); none in 2029.
    expect(electionRows(HARTFORD)).toEqual(town.slice(0, 3));
  });

  it('filing tracks follow the track set', () => {
    // 2027: the primary petition on the thirty-fourth day before 14 September (11 August); the
    // nominating petition on the ninetieth day before 2 November (4 August); the write-in from 4
    // August to the fourteenth day before early voting, the twenty-ninth day before the election
    // (4 October).
    const slug = onlyOffice(WEST_HARTFORD).slug;
    const election = (date: string, party: string | null) =>
      electionsOf(run, slug).find((e) => e.election_date === date && e.party === party);
    const primary = election('2027-09-14', 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2027-08-11', '16:00']]);
    const general = election('2027-11-02', null);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', null, '2027-08-04', '16:00'],
      ['write_in', '2027-08-04', '2027-10-04', '16:00'],
    ]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every school district of stage 1 (the
    // compact fixture school-units.ndjson): each town's or city's system is named by Hartford's or
    // Waterbury's entry or by the placeholder entry; each regional district matches no entry and takes PIPE-expand
    // step 3's placeholder office.
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const saved = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { kind: string; name: string });
    expect(saved).toHaveLength(166);
    const [type, ...others] = (await mine()).government_types;
    expect(others).toEqual([]);
    if (type === undefined) {
      throw new Error('no school district type');
    }
    expect(type.elected.value).toBe(true);
    const counts = new Map<string, number>();
    let uncovered = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('school_district');
      const applying = type.offices.filter((entry: OfficeEntry, j: number) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, null),
      );
      const ordinary = applying.filter((entry) => entry.placeholder !== true);
      expect(ordinary.length, unit.name).toBeLessThanOrEqual(1);
      const key =
        ordinary[0]?.key ??
        applying.find((entry) => entry.placeholder === true)?.key ??
        'step-3-placeholder';
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (key === 'step-3-placeholder' && !/^Regional School District \d+$/.test(unit.name)) {
        uncovered += 1;
      }
    }
    expect(uncovered).toBe(0);
    expect(Object.fromEntries(counts)).toEqual({
      'hartford-board-of-education': 1,
      'waterbury-board-of-education': 1,
      'town-board-of-education': 147,
      'step-3-placeholder': 17,
    });
  });
});
