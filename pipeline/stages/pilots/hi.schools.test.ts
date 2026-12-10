// Hawaii's school and education fragment, alone (D-950, D-951). Hawaii's one public school system
// is run statewide by a Board of Education the Governor appoints (Haw. Const. art. X, sec. 2), so
// the fragment writes one school government type that is not elected and no office. The test checks
// the fragment alone, the whole test template it makes with the schools part, that the fragment and
// the part name no id between them, and that a school unit, built for the test and the saved
// listing unit, matches the type and so takes no office. The statute pass block checks the same on
// the merged template with the state's module: no school or education office, so no power, term
// start, pay or ceiling (D-942).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiRules } from '@citizenrun/rules/states/hi';
import { hiSchoolsPart } from '@citizenrun/rules/states/hi/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
} from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'schools.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'hi');
const SAVED = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'hi', 'schools');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
/** The listing's one Hawaii school unit, on the dependent school tab, with no county. */
const SCHOOL_UNIT = 'census:228096';

const SCHOOL_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'community-college-board',
  'state-education-board',
  'school-superintendent',
  'university-regent',
]);

/**
 * The schools part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's chambers, federal block, statewide entries and party committee) declared to answer
 * nothing, so the lone fragment validates while the part itself declares none.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const named: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((type) => type.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(named.map((o) => o.schedule))],
    trackSets: [...new Set(named.map((o) => o.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'HI',
    holidays: (year) => ({ state: 'HI', year, holidays: federalHolidays(year) }),
    parts: [hiSchoolsPart, stubs],
  });
}

/**
 * A school unit built for this test, not a listing row: whatever the state's one school system's
 * school level, the type's `school_levels: null` takes it.
 */
function testSchoolUnit(schoolLevel: string | null): ExpandUnit {
  return {
    key: 'census:test-school-unit',
    kind: 'school_district',
    name: 'Test school unit',
    population: null,
    censusActive: true,
    timezone: 'Pacific/Honolulu',
    unitTypeCode: null,
    functionName: null,
    schoolLevel,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: 'parent_fallback:test:all',
    exactViaKeys: [],
  };
}

let fragmentText: string;
let whole: FragmentTemplate;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'hi-schools-'));
  const templatePath = join(scratch, 'hi.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(SAVED),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('Hawaii school and education fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'schools', { officeTypeIds }, { state: 'HI' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the school system is not elected', () => {
    // One government type of kind school_district, appointed (Haw. Const. art. X, sec. 2), with no
    // office; no statewide entry, county set or calendar page, because the Board of Education,
    // the superintendent and the regents are all appointed (art. X, secs. 2, 3 and 6).
    expect(parseYaml(fragmentText, 'schools.yaml')).toEqual({
      schema_version: 1,
      state: 'HI',
      government_types: [
        {
          key: 'school-district',
          kind: 'school_district',
          unit_type_codes: null,
          school_levels: null,
          elected: {
            value: false,
            source_url: 'https://lrb.hawaii.gov/constitution/',
            quote:
              'The governor shall nominate and, by and with the advice and consent of the senate, appoint the members of the board of education, as provided by law.',
            citation: 'Haw. Const. art. X, § 2',
          },
          offices: [],
        },
      ],
    });
    expect(whole.stubbed).toContain('statewide');
    expect(whole.stubbed).toContain('county_sets');
  });

  it('no office of the family is made', () => {
    const offices = [
      ...whole.template.government_types.flatMap((type) => type.offices),
      ...whole.template.statewide,
    ];
    expect(offices.filter((office) => SCHOOL_TYPES.has(office.office_type))).toEqual([]);
    expect(whole.template.government_types.map((type) => [type.key, type.kind])).toEqual([
      ['school-district', 'school_district'],
    ]);
  });

  it('a school unit matches the appointed type, so it takes no office and no placeholder', () => {
    // PIPE-expand: a unit whose government type is not elected gets no office (outcome
    // `not_elected`), where a unit with no matching type would get a placeholder.
    const index = whole.template.government_types.findIndex((t) => t.key === 'school-district');
    for (const level of [null, '03 - ELEMENTARY AND SECONDARY']) {
      expect(matchUnit(testSchoolUnit(level), whole.template)).toEqual({
        kind: 'government_type',
        index,
      });
    }
    expect(whole.template.government_types[index]?.elected.value).toBe(false);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    // Neither names one: the fragment has no office, and the part declares no schedule or track set.
    expect(fragmentText).not.toMatch(/\bschedule:|\btrack_set:/);
    expect(hiSchoolsPart.schedules).toEqual([]);
    expect(hiSchoolsPart.trackSets).toEqual([]);
  });

  it('each saved unit expands to its offices: the school system gets none', async () => {
    // The 2026 listing's one Hawaii school unit (PID6 228096, "HAWAII PUBLIC SCHOOLS", on the
    // dependent school tab, school level "03 - ELEMENTARY AND SECONDARY", no county) matches the
    // appointed type, so it takes no office, no placeholder and no election.
    const units = await loadPilotUnits(SAVED);
    expect(
      units.listing.map((row) => [
        row.pid6,
        row.tab,
        row.school_level_description,
        row.fips_county,
      ]),
    ).toEqual([['228096', 'DEP School Dist', '03 - ELEMENTARY AND SECONDARY', null]]);
    expect(units.jurisdictions.map((j) => [j.source_key, j.kind])).toEqual([
      [SCHOOL_UNIT, 'school_district'],
      ['state:HI', 'state'],
    ]);
    expect(officesOf(run, SCHOOL_UNIT)).toEqual([]);
    expect(placeholderCount(run, 'school_district')).toBe(0);
    expect(officesOf(run, SCHOOL_UNIT).flatMap((o) => electionsOf(run, o.slug))).toEqual([]);
  });
});

describe('Hawaii statute pass, school', () => {
  // The statute pass's school cases (powers, term start, pay and ceilings, superintendents, regents)
  // have no subject in Hawaii: the Board of Education, the superintendent and the regents are
  // appointed (Haw. Const. art. X, secs. 2, 3 and 6; HRS 302A-121), so these cases check that the
  // merged template still elects none of them and that the school system expands to nothing.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules: hiRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = result.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: hiRules,
      units: await loadPilotUnits(SAVED),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('the merged template elects no school or education office', () => {
    const entries = [
      ...merged.government_types.flatMap((type) => type.offices),
      ...merged.statewide,
      ...merged.special_districts.flatMap((block) => block.offices),
    ];
    expect(entries.filter((entry) => SCHOOL_TYPES.has(entry.office_type))).toEqual([]);
    const schoolTypes = merged.government_types.filter((type) => type.kind === 'school_district');
    expect(
      schoolTypes.map((type) => [
        type.key,
        type.elected.value,
        type.elected.source_url,
        type.elected.citation,
        type.offices.length,
      ]),
    ).toEqual([
      [
        'school-district',
        false,
        'https://lrb.hawaii.gov/constitution/',
        'Haw. Const. art. X, § 2',
        0,
      ],
    ]);
  });

  it('the school system expands to no office, power, pay or ceiling', () => {
    expect(officesOf(mergedRun, SCHOOL_UNIT)).toEqual([]);
    expect(placeholderCount(mergedRun, 'school_district')).toBe(0);
    const schoolOffices = mergedRun.expand.offices.filter((office) =>
      SCHOOL_TYPES.has(office.office_type_id),
    );
    expect(schoolOffices).toEqual([]);
    // Every power row belongs to an office of the run, and none to a school or education type.
    const typeOf = new Map(
      mergedRun.expand.offices.map((office) => [office.slug, office.office_type_id]),
    );
    const powerTypes = new Set(
      mergedRun.expand.officePowers.map((row) => typeOf.get(row.office_key)),
    );
    expect(mergedRun.expand.officePowers.length).toBeGreaterThan(0);
    expect(powerTypes.has(undefined)).toBe(false);
    expect([...powerTypes].filter((type) => type !== undefined && SCHOOL_TYPES.has(type))).toEqual(
      [],
    );
    // The state's own offices still expand from the saved state unit, so the run is not empty.
    expect(officesOf(mergedRun, 'state:HI').length).toBeGreaterThan(0);
  });
});
