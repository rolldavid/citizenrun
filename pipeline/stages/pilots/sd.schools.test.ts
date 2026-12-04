// South Dakota's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of counties 46011, 46033 and 46083 with the family's rules part. Every expected
// value below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdSchoolsPart } from '@citizenrun/rules/states/sd/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'schools');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'lennox-school-board',
  'sioux-valley-school-board',
  'school-board',
]);

const LENNOX = 'census:211597'; // 03, Lennox School District 41-4 (Lincoln)
const SIOUX_VALLEY = 'census:113230'; // 03, Sioux Valley School District 05-5 (Brookings)
const HARRISBURG = 'census:113243'; // 03, Harrisburg School District 41-2 (Lincoln)
const ELK_MOUNTAIN = 'census:202576'; // 01, Elk Mountain School District 16-2 (Custer)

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
    state: 'SD',
    holidays: (year) => ({ state: 'SD', year, holidays: federalHolidays(year) }),
    parts: [sdSchoolsPart, stubbedSectionsPart(template, sdSchoolsPart)],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'sd-schools-'));
  const templatePath = join(scratch, 'sd.yaml');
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

describe('SD school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'SD' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly { offices: readonly { schedule: string; track_set: string }[] }[];
    };
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...sdSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...sdSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value]),
    ).toEqual([
      ['school-district', ['01 - ELEMENTARY ONLY', '03 - ELEMENTARY AND SECONDARY'], true],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Lennox's board policy: seven members elected at large; Sioux Valley's: five.
    expect(own(LENNOX)).toEqual([
      ['school-board', 'Lennox School District 41-4 School Board', 7, false],
    ]);
    expect(own(SIOUX_VALLEY)).toEqual([
      ['school-board', 'Sioux Valley School District 05-5 School Board', 5, false],
    ]);
    // A board of five, seven or nine (13-8-2) that no official source read sizes: the placeholder
    // board of the `placeholder: true` entry (PIPE-expand step 2), an elementary district included.
    expect(own(HARRISBURG)).toEqual([
      ['school-board', 'Harrisburg School District 41-2 School Board', 1, true],
    ]);
    expect(own(ELK_MOUNTAIN)).toEqual([
      ['school-board', 'Elk Mountain School District 16-2 School Board', 1, true],
    ]);
  });

  it('the boards are nonpartisan, paid as each board resolves, three-year terms', () => {
    const lennox = officeTitled('Lennox School District 41-4 School Board');
    expect(lennox.partisan).toBe(false);
    expect(lennox.term_years).toBe(3);
    expect(lennox.body_size).toBe(7);
    expect(lennox.pay_annual_cents).toBeNull();
    const siouxValley = officeTitled('Sioux Valley School District 05-5 School Board');
    expect(siouxValley.term_years).toBe(3);
    expect(siouxValley.body_size).toBe(5);
    const harrisburg = officeTitled('Harrisburg School District 41-2 School Board');
    expect(harrisburg.partisan).toBe(false);
    expect(harrisburg.body_size).toBeNull();
    expect(harrisburg.term_years).toBeNull();
  });

  it('school boards have no computed election', () => {
    // Each board picks the June or the November day every year (13-7-10): the schedule gives no
    // contest, so no office of the family has an election.
    for (const title of [
      'Lennox School District 41-4 School Board',
      'Sioux Valley School District 05-5 School Board',
      'Harrisburg School District 41-2 School Board',
      'Elk Mountain School District 16-2 School Board',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });
});
