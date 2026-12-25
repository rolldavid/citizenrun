// Indiana's school and education boards fragment (D-950): checked alone, and expanded over saved
// units of counties 18003, 18089 and 18097 with the family's rules part. Every expected value below
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { inSchoolsPart } from '@citizenrun/rules/states/in/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'in');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set(['school-board']);

const FORT_WAYNE = 'census:212733'; // Fort Wayne Community Schools (Allen)
const INDIANAPOLIS = 'census:104290'; // Indianapolis Public Schools (Marion)
const EAST_CHICAGO = 'census:179287'; // City of East Chicago School District (Lake, Central time)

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
    state: 'IN',
    holidays: (year) => ({ state: 'IN', year, holidays: federalHolidays(year) }),
    parts: [inSchoolsPart, stubbedSectionsPart(template, inSchoolsPart)],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'in-schools-'));
  const templatePath = join(scratch, 'in.yaml');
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

/** The unit's own district: the one district stage 1 gives the unit. */
function unitDistrict(key: string): string {
  const own = units.districts.filter((d) => d.jurisdiction_key === key);
  expect(own, key).toHaveLength(1);
  return own[0]?.source_key ?? '';
}

describe('IN school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'IN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly { offices: readonly { schedule: string; track_set: string }[] }[];
    };
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...inSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...inSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-corporation');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(expect.arrayContaining([['school-corporation', true]]));
  });

  it('each saved unit expands to its offices', () => {
    // No section read sizes a board: each corporation's plan does (IC 20-23-4-28), so every unit
    // gets the board's placeholder office, one seat (08 section 5.6 rule 2; PIPE-expand step 2).
    expect(own(FORT_WAYNE)).toEqual([
      ['school-board', 'Fort Wayne Community Schools School Board', 1, false],
    ]);
    expect(own(INDIANAPOLIS)).toEqual([
      ['school-board', 'Indianapolis Public Schools School Board', 1, false],
    ]);
    expect(own(EAST_CHICAGO)).toEqual([
      ['school-board', 'City of East Chicago School District School Board', 1, false],
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    for (const [key, title] of [
      [FORT_WAYNE, 'Fort Wayne Community Schools School Board'],
      [INDIANAPOLIS, 'Indianapolis Public Schools School Board'],
      [EAST_CHICAGO, 'City of East Chicago School District School Board'],
    ] as const) {
      const board = officeTitled(title);
      expect(board.office_type_id, title).toBe('school-board');
      expect(board.placeholder, title).toBe(false);
      expect(board.seat_count_known, title).toBe(false);
      expect(board.seats, title).toBe(1);
      expect(board.body_size, title).toBeNull();
      expect(board.term_years, title).toBeNull();
      expect(board.partisan, title).toBe(true);
      expect(board.pay_annual_cents, title).toBeNull();
      expect(board.seats_up_next, title).toBeNull();
      expect(board.district_key, title).toBe(unitDistrict(key));
      expect(
        run.expand.officePowers.filter((p) => p.office_key === board.slug).length,
        title,
      ).toBeGreaterThan(0);
    }
  });

  it('no election year is guessed', () => {
    // A board's seats are on the general elections its plan sets, which no free statewide source
    // gives: with no cycle from a result, the schedule gives no contest (D-923).
    for (const title of [
      'Fort Wayne Community Schools School Board',
      'Indianapolis Public Schools School Board',
      'City of East Chicago School District School Board',
    ]) {
      expect(electionsOf(run, officeTitled(title).slug), title).toEqual([]);
    }
  });
});

describe('Indiana statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Allen (18003), Lake (18089) and Marion (18097).
  let merged: PilotRun;
  let template: PilotRun['template']['template'];

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: inRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function boardEntry() {
    const entry = template.government_types
      .find((type) => type.key === 'school-corporation')
      ?.offices.find((office) => office.key === 'school-board');
    if (entry === undefined) {
      throw new Error('no school-board entry');
    }
    return entry;
  }

  function board(key: string) {
    const office = officesOf(merged, key).find((o) => o.office_type_id === 'school-board');
    if (office === undefined) {
      throw new Error(`no school board for ${key}`);
    }
    return office;
  }

  it('a placeholder board carries no statute powers and no defaults', () => {
    // The school-board template entry carries its cited IC 20-26-5-4 powers, while expanded
    // placeholder offices still receive no power rows.
    expect(boardEntry().powers).toEqual([
      {
        power: 'school-governance',
        relevance: 3,
        citation: 'IC 20-26-5-4(a)(2)',
        source_url: 'https://iga.in.gov/laws/2026/ic/titles/20',
        quote:
          'To take charge of, manage, and conduct the educational affairs of the school corporation and to establish, locate, and provide the necessary schools, school libraries, other libraries where permitted by law, other buildings, facilities, property, and equipment.',
      },
      {
        power: 'public-employee-bargaining',
        relevance: 2,
        citation: 'IC 20-26-5-4(a)(8)(A)',
        source_url: 'https://iga.in.gov/laws/2026/ic/titles/20',
        quote:
          'Employ, contract for, and discharge superintendents, supervisors, principals, teachers, librarians, athletic coaches',
      },
    ]);
    expect(boardEntry().seat_count_known).toBe(false);
    for (const key of [FORT_WAYNE, INDIANAPOLIS, EAST_CHICAGO]) {
      const office = board(key);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => p.power_id)
          .sort(),
        key,
      ).toEqual(['public-employee-bargaining', 'school-governance']);
    }
  });

  it('terms start as the law says', () => {
    // The Election Division's 2026 calendar, under Friday, January 1, 2027: "First day of term of
    // individuals elected as a school board member in the 2026 general election except as otherwise
    // provided in the school corporation's organizational plan."
    const rule = boardEntry().term_start;
    expect(rule?.value).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
    expect(rule?.citation).toBe('IC 3-5-4-11; IC 20-23-4-30');
    expect(rule?.source_url).toBe(
      'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
    );
    expect(rule?.quote.startsWith('FRIDAY, JANUARY 1, 2027 ')).toBe(true);
    expect(
      rule?.quote.endsWith(
        'First day of term of individuals elected as a school board member in the 2026 general election except as otherwise provided in the school corporation’s organizational plan.',
      ),
    ).toBe(true);
    if (rule) {
      expect(termStartDate(rule.value, 2026)).toBe('2027-01-01');
      expect(termStartDate(rule.value, 2028)).toBe('2029-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // SEA 287 (P.L. 195-2025) caps a member's pay at ten percent of the lowest starting teacher
    // salary of the corporation: a share of each corporation's own schedule, not an amount, so no
    // maximum is written and the pay stays the body's.
    expect(boardEntry().pay).toEqual({ local: true });
    for (const key of [FORT_WAYNE, INDIANAPOLIS, EAST_CHICAGO]) {
      const office = board(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual([null, null, null, null, null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // Indiana's voters elect no state board of education, no superintendent of schools, no
    // community college trustees and no university trustees: the merged template has no entry of
    // those types, and no saved unit, the state included, gets an office of them.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'state-education-board',
      'community-college-board',
    ]);
    const entries = [
      ...template.government_types.flatMap((type) => type.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((block) => block.offices),
    ];
    expect(entries.filter((entry) => types.has(entry.office_type))).toEqual([]);
    expect(officesOf(merged, 'state:IN').length).toBeGreaterThan(0);
    expect(merged.expand.offices.filter((office) => types.has(office.office_type_id))).toEqual([]);
  });
});
