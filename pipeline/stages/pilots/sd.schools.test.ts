// South Dakota's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of counties 46011, 46033 and 46083 with the family's rules part. Every expected
// value below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { sdSchoolsPart } from '@citizenrun/rules/states/sd/schools';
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
      ['school-board', 'Harrisburg School District 41-2 School Board', 1, false],
    ]);
    expect(own(ELK_MOUNTAIN)).toEqual([
      ['school-board', 'Elk Mountain School District 16-2 School Board', 1, false],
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

describe('South Dakota statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of counties 46011, 46033 and 46083 and their school districts.
  const MERGED = join(repoRoot(), 'data', 'templates', 'sd');
  const SDCL = 'https://sdlegislature.gov/api/Statutes/';
  const OWN = ['lennox-school-board', 'sioux-valley-school-board', 'school-board'] as const;
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: sdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'sd'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? [])
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // Every board of Title 13: general charge of the schools (13-8-39), a general fund levy under
    // the state's maximum (10-12-42), teachers' contracts bargained with their unit (3-18-8.2) and
    // the depositories of the district's funds (13-16-15).
    for (const key of OWN) {
      expect(
        entries.get(key)?.powers.map((p) => [p.power, p.relevance, p.source_url]),
        key,
      ).toEqual([
        ['school-governance', 3, `${SDCL}13-8-39.html`],
        ['property-tax-levy', 2, `${SDCL}10-12-42.html`],
        ['public-employee-bargaining', 2, `${SDCL}3-18-8.2.html`],
        ['public-fund-investment', 3, `${SDCL}13-16-15.html`],
      ]);
    }
    expect(entries.get('school-board')?.powers[0]?.quote).toBe(
      'As provided and limited by law, the school board has general charge, direction and management of the schools of the district and control and care of all property belonging to it.',
    );
    expect(entries.get('school-board')?.powers[1]?.quote).toBe(
      'The school district may elect to tax at less than the maximum amounts set forth in this section.',
    );
    // The two sized boards get their entry's rows, each with its quote and source.
    const lennox = powersOf('Lennox School District 41-4 School Board');
    expect(lennox).toEqual(listed('lennox-school-board'));
    expect(lennox.map((p) => [p[0], p[1]])).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 3],
      ['school-governance', 3],
    ]);
    expect(powersOf('Sioux Valley School District 05-5 School Board')).toEqual(
      listed('sioux-valley-school-board'),
    );
    // A placeholder board carries no rows (PIPE-expand step 2), its entry's list notwithstanding.
    const harrisburg = mergedOffice('Harrisburg School District 41-2 School Board');
    expect(harrisburg.placeholder).toBe(false);
    expect(harrisburg.seat_count_known).toBe(false);
    expect(
      merged.expand.officePowers.filter((p) => p.office_key === harrisburg.slug).length,
    ).toBeGreaterThan(0);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The listed powers replace the type's defaults: the abatement default is not carried, since
    // only the county commission adopts a discretionary formula (10-6-137), and no row is left
    // without its quote.
    for (const title of [
      'Lennox School District 41-4 School Board',
      'Sioux Valley School District 05-5 School Board',
    ]) {
      const rows = powersOf(title);
      expect(
        rows.map((p) => p[0]),
        title,
      ).not.toContain('school-tax-abatements');
      expect(
        rows.filter((p) => p[2] === null),
        title,
      ).toEqual([]);
    }
  });

  it('school terms start at the first meeting after the canvass (0-to-45-day window)', () => {
    // SDCL 13-8-14: a newly elected member qualifies and assumes membership at the first school
    // board meeting following the canvass (0-to-45-day window).
    const canvassWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 45 },
    };
    for (const key of OWN) {
      expect(entries.get(key)?.term_start?.value, key).toEqual(canvassWindow);
      expect(entries.get(key)?.term_start?.citation, key).toBe('SDCL 13-8-14');
    }
  });

  it('school and district pay and ceilings', () => {
    // 13-8-37: each board sets its members' per diem, so every entry keeps { local: true }. Its
    // ceiling (the Board of Education Standards' per diem) has no template field and is not
    // written here, so no office carries a pay figure or a maximum.
    for (const key of OWN) {
      expect(entries.get(key)?.pay, key).toEqual({ local: true });
    }
    for (const title of [
      'Lennox School District 41-4 School Board',
      'Sioux Valley School District 05-5 School Board',
      'Harrisburg School District 41-2 School Board',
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
    // The secretary of education is appointed (1-32-3), a district's board employs its
    // superintendent (13-10-2), and the Governor appoints the Board of Regents (13-49-1), the Board
    // of Education Standards (1-45-6.1) and the Board of Technical Education (13-39A-2): no entry
    // and no office of these types.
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
