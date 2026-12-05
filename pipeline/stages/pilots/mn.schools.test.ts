// Minnesota's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of counties 27025, 27053, 27131 and 27137 with the family's rules
// part. Every expected value below is written by hand from the fragment, the saved units and the
// cited sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mnSchoolsPart } from '@citizenrun/rules/states/mn/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'schools');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'school-board',
  'minneapolis-school-board-at-large',
  'minneapolis-school-board-districts',
  'school-board-unsized',
]);

const NORTHFIELD = 'census:107355'; // 03, Northfield Public School District (Rice)
const MINNEAPOLIS = 'census:188327'; // 03, Minneapolis Public School District (Hennepin)
const DULUTH = 'census:203318'; // 03, Duluth Public School District (St. Louis)
const FRANCONIA = 'census:180045'; // 06, Franconia Public School District (Chisago), a common district
const NORTHLAND = 'census:198301'; // 05, Northland Learning Center (St. Louis)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRulesPart): StateRulesPart {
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

function composed(template: StateTemplate): StateRules {
  return composeStateRules({
    state: 'MN',
    holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
    parts: [mnSchoolsPart, stubbedSectionsPart(template, mnSchoolsPart)],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'mn-schools-'));
  const templatePath = join(scratch, 'mn.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units,
    today: TODAY,
    now: NOW,
  });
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

describe('MN school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly { offices: readonly { schedule: string; track_set: string }[] }[];
    };
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...mnSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...mnSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(
      expect.arrayContaining([
        ['school-district', true],
        ['joint-powers-education-district', false],
      ]),
    );
  });

  it('each saved unit expands to its offices', () => {
    // An independent district's board: six directors elected at large (123B.09, subd. 1).
    expect(own(NORTHFIELD)).toEqual([
      ['school-board', 'Northfield Public School District School Board', 6, false],
    ]);
    // Special School District No. 1: three at large and six by district (128D.055, subd. 1).
    expect(own(MINNEAPOLIS)).toEqual([
      ['school-board', 'Minneapolis Public School District School Board, At Large', 3, false],
      ['school-board', 'Minneapolis Public School District School Board, District 1', 1, false],
      ['school-board', 'Minneapolis Public School District School Board, District 2', 1, false],
      ['school-board', 'Minneapolis Public School District School Board, District 3', 1, false],
      ['school-board', 'Minneapolis Public School District School Board, District 4', 1, false],
      ['school-board', 'Minneapolis Public School District School Board, District 5', 1, false],
      ['school-board', 'Minneapolis Public School District School Board, District 6', 1, false],
    ]);
    // No official source read gives Duluth's board or the common district's: each gets the
    // unsized board's placeholder office (PIPE-expand step 2).
    expect(own(DULUTH)).toEqual([
      ['school-board', 'Duluth Public School District School Board', 1, true],
    ]);
    expect(own(FRANCONIA)).toEqual([
      ['school-board', 'Franconia Public School District School Board', 1, true],
    ]);
    // A joint powers board is made of the parties' representatives (471.59, subd. 2): no office.
    expect(officesOf(run, NORTHLAND)).toEqual([]);
  });

  it('a ward-less district seat falls back to the district', () => {
    // Minneapolis's school election districts are not a layer of the capture: each district seat
    // sits on a parent fallback of the unit.
    const seat = officeTitled('Minneapolis Public School District School Board, District 4');
    expect(seat.district_key).toBe(`parent_fallback:${MINNEAPOLIS}:district-4`);
  });

  it('the boards are nonpartisan, paid as each board resolves, four-year terms', () => {
    const northfield = officeTitled('Northfield Public School District School Board');
    expect(northfield.partisan).toBe(false);
    expect(northfield.term_years).toBe(4);
    expect(northfield.body_size).toBe(6);
    expect(northfield.pay_annual_cents).toBeNull();
    const atLarge = officeTitled('Minneapolis Public School District School Board, At Large');
    expect(atLarge.body_size).toBe(9);
    expect(atLarge.term_years).toBe(4);
    const duluth = officeTitled('Duluth Public School District School Board');
    expect(duluth.body_size).toBeNull();
    expect(duluth.term_years).toBeNull();
  });

  it('no election year is guessed', () => {
    // Each board chooses the odd or the even year (205A.04, subd. 3) and no free statewide source
    // gives a board's year or its groups: a four-year term on a yearly schedule elects in no
    // contest (D-923), and the placeholder boards' schedule gives none.
    for (const title of [
      'Northfield Public School District School Board',
      'Minneapolis Public School District School Board, At Large',
      'Minneapolis Public School District School Board, District 1',
      'Duluth Public School District School Board',
      'Franconia Public School District School Board',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });
});
