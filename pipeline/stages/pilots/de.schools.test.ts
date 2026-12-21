// Delaware's schools family (D-950): the fragment `data/templates/de/schools.yaml` checked alone and
// expanded with `fragmentTemplateForTest` and the family's rules part, over saved units: Capital
// (the general-law board of five), Red Clay Consolidated (one of the four New Castle County boards of
// seven), Indian River (ten members from five representative districts), Cape Henlopen and Milford
// (seven each) and Polytech (a vocational-technical district, appointed). Every expected value below
// is written by hand from the fragment, its cited sections and the saved listing rows, never
// computed by the code under test. Only this family's offices are asserted.
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { deRules } from '@citizenrun/rules/states/de';
import { deSchoolsPart } from '@citizenrun/rules/states/de/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'schools');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'de',
  'schools',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const CAPITAL = 'census:124213';
const RED_CLAY = 'census:213001';
const INDIAN_RIVER = 'census:178597';
const CAPE_HENLOPEN = 'census:184700';
const MILFORD = 'census:178599';
const POLYTECH = 'census:210141';

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !deSchoolsPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !deSchoolsPart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DE',
    holidays: (year) => ({ state: 'DE', year, holidays: [] }),
    parts: [deSchoolsPart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'de-schools-'));
  const templatePath = join(dir, 'de.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function onlyOffice(key: string) {
  const offices = officesOf(run, key);
  expect(offices, key).toHaveLength(1);
  const [only] = offices;
  if (only === undefined) {
    throw new Error(`no office of ${key}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

// The May elections in the window (400 days before 2026-12-15 to 1,095 after): the second Tuesday
// of May of 2026 to 2029 (14 Del. C. § 1072(c)). May 1, 2026 is a Friday, so May 12; 2027 a
// Saturday, so May 11; 2028 a Monday, so May 9; 2029 a Tuesday, so May 8.
const MAY_ELECTIONS = [
  '2026-05-12 general',
  '2027-05-11 general',
  '2028-05-09 general',
  '2029-05-08 general',
];

describe('Delaware schools family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'DE' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DE',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: { key: string; kind: string; elected: { value: boolean } }[];
      statewide?: unknown[];
    };
    expect(own.government_types.map((t) => [t.key, t.kind, t.elected.value])).toEqual([
      ['school-district', 'school_district', true],
      ['vocational-technical-district', 'school_district', false],
    ]);
    // No statewide education office is elected in Delaware.
    expect(own.statewide).toBeUndefined();
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'school_district')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...deSchoolsPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...deSchoolsPart.trackSets].sort(),
    );
  });

  it('a school district gets its board', () => {
    // § 1052(a), (d): five members, four-year terms; elected in part each May with no stated split
    // (§ 1052(c)), so each May election is the board's with its seats up not known.
    expect(rows(CAPITAL)).toEqual([
      ['Capital School District Board of Education', 'school-board', 5, 4, false],
    ]);
    const board = onlyOffice(CAPITAL);
    expect(board.partisan).toBe(false);
    expect(board.seats_up_next).toBeNull();
    expect(dates(board.slug)).toEqual(MAY_ELECTIONS);
  });

  it('school boards elect in May with a notice of candidacy by the first Friday in March', () => {
    // § 1075(a)(1)a.: 4:30 p.m. on the first Friday in March. March 1, 2027 is a Monday, so the
    // first Friday is March 5; March 1, 2028 is a Wednesday, so March 3.
    const slug = onlyOffice(CAPITAL).slug;
    const byDate = new Map(electionsOf(run, slug).map((e) => [e.election_date, e]));
    expect(byDate.get('2027-05-11')?.elects_outright).toBe(true);
    expect(
      tracksOf(run, byDate.get('2027-05-11')?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-03-05', '16:30']]);
    expect(
      tracksOf(run, byDate.get('2028-05-09')?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2028-03-03', '16:30']]);
  });

  it('the New Castle County boards of seven', () => {
    // § 1066A(a)(1), (2): seven members, four-year terms, elected by the voters of the whole district.
    expect(rows(RED_CLAY)).toEqual([
      ['Red Clay Consolidated School District Board of Education', 'school-board', 7, 4, false],
    ]);
    expect(dates(onlyOffice(RED_CLAY).slug)).toEqual(MAY_ELECTIONS);
  });

  it('Indian River elects two members from each of five representative districts', () => {
    // § 1068(a), (b), (g): ten members, five representative districts, each member elected by the
    // voters of the member's district. Chapter 10 names no year for a district's seats, so no
    // election is computed for them (D-923).
    expect(rows(INDIAN_RIVER)).toEqual([
      ['Indian River School District Board of Education, District 1', 'school-board', 2, 4, false],
      ['Indian River School District Board of Education, District 2', 'school-board', 2, 4, false],
      ['Indian River School District Board of Education, District 3', 'school-board', 2, 4, false],
      ['Indian River School District Board of Education, District 4', 'school-board', 2, 4, false],
      ['Indian River School District Board of Education, District 5', 'school-board', 2, 4, false],
    ]);
    const offices = officesOf(run, INDIAN_RIVER);
    expect(offices.map((o) => o.district_key).sort()).toEqual([
      'parent_fallback:census:178597:district-1',
      'parent_fallback:census:178597:district-2',
      'parent_fallback:census:178597:district-3',
      'parent_fallback:census:178597:district-4',
      'parent_fallback:census:178597:district-5',
    ]);
    for (const office of offices) {
      expect(dates(office.slug), office.title).toEqual([]);
    }
  });

  it('Cape Henlopen and Milford boards of seven', () => {
    // §§ 1069(a) and 1070: seven members each, chosen by the voters of the whole district.
    expect(rows(CAPE_HENLOPEN)).toEqual([
      ['Cape Henlopen School District Board of Education', 'school-board', 7, 4, false],
    ]);
    expect(rows(MILFORD)).toEqual([
      ['Milford School District Board of Education', 'school-board', 7, 4, false],
    ]);
    expect(dates(onlyOffice(MILFORD).slug)).toEqual(MAY_ELECTIONS);
  });

  it('a vocational-technical district gets no office', () => {
    // § 1064(a): the Governor appoints the board.
    expect(officesOf(run, POLYTECH)).toEqual([]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check: every school district unit of stage 1 of an
    // elected type matches an office entry; the vocational-technical type is appointed.
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const units = text
      .split('\n')
      .filter((line) => line !== '')
      .map(
        (line) =>
          JSON.parse(line) as {
            key: string;
            kind: string;
            name: string;
            SCHOOL_LEVEL_DESCRIPTION: string | null;
            POPULATION: number | null;
          },
      );
    const types = fragment.template.government_types.filter((t) => t.kind === 'school_district');
    const counts = { units: units.length, matched: 0, appointed: 0, uncovered: 0 };
    for (const unit of units) {
      expect(unit.kind, unit.key).toBe('school_district');
      const type = types.find((t) =>
        t.school_levels?.includes(unit.SCHOOL_LEVEL_DESCRIPTION ?? ''),
      );
      if (type === undefined) {
        counts.uncovered += 1;
      } else if (!type.elected.value) {
        counts.appointed += 1;
      } else if (
        type.offices.some((entry, j) =>
          appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
        )
      ) {
        counts.matched += 1;
      } else {
        counts.uncovered += 1;
      }
    }
    expect(counts).toEqual({ units: 19, matched: 16, appointed: 3, uncovered: 0 });
  });

  it('each regular district matches exactly one board entry', async () => {
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const regular = fragment.template.government_types.find((t) => t.key === 'school-district');
    const byEntry = new Map<string, number>();
    for (const line of text.split('\n').filter((l) => l !== '')) {
      const unit = JSON.parse(line) as {
        name: string;
        SCHOOL_LEVEL_DESCRIPTION: string | null;
        POPULATION: number | null;
      };
      if (unit.SCHOOL_LEVEL_DESCRIPTION !== '03 - ELEMENTARY AND SECONDARY') {
        continue;
      }
      const matches = (regular?.offices ?? []).filter((entry, j) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
      );
      expect(matches, unit.name).toHaveLength(1);
      const key = matches[0]?.key ?? '';
      byEntry.set(key, (byEntry.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...byEntry].sort())).toEqual({
      'cape-henlopen-school-board': 1,
      'indian-river-school-board': 1,
      'milford-school-board': 1,
      'new-castle-reorganized-school-board': 4,
      'school-board': 9,
    });
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from statute.
    for (const year of [2022, 2023, 2024, 2025, 2026]) {
      const name = `${String(year)}-school.fixtures.ts`;
      const fixtureText = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(fixtureText, name).not.toContain('2028-01-01');
      expect(fixtureText, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

// The statute pass (D-942): the merged folder data/templates/de/ expanded with the registered
// module over the same saved units. Every expected value is written by hand from the section the
// fragment cites, read on the Delaware Code site.
const MERGED = join(repoRoot(), 'data', 'templates', 'de');
const SUBCHAPTER_III = 'https://delcode.delaware.gov/title14/c010/sc03/index.html';
const SCHOOL_TAXES = 'https://delcode.delaware.gov/title14/c019/sc01/index.html';
const EMPLOYMENT_RELATIONS = 'https://delcode.delaware.gov/title14/c040/index.html';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string, citation: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * Every reorganized district's board: it administers and supervises the district's schools and
 * determines their policy (14 Del. C. § 1043); it levies the district's school tax, but a new or
 * higher tax waits for the district's voters (§§ 1903, 1911); and as the public school employer it
 * bargains with its employees' exclusive representative (§ 4002(f), (q)).
 */
const BOARD_POWERS: readonly PowerRow[] = [
  ['school-governance', 3, SUBCHAPTER_III, '14 Del. C. § 1043'],
  ['property-tax-levy', 2, SCHOOL_TAXES, '14 Del. C. § 1903(a)'],
  ['public-employee-bargaining', 2, EMPLOYMENT_RELATIONS, '14 Del. C. § 4002(f), (q)'],
];

const BOARD_KEYS = [
  'school-board',
  'new-castle-reorganized-school-board',
  'indian-river-school-board',
  'cape-henlopen-school-board',
  'milford-school-board',
];

/** The school and education office types no Delaware voter elects. */
const NOT_ELECTED_TYPES = [
  'community-college-board',
  'school-superintendent',
  'state-education-board',
  'university-regent',
];

describe('Delaware statute pass, school', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: deRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'de'));
  }, 120_000);

  function boardEntry(key: string): OfficeEntry {
    const found = template.government_types
      .filter((t) => t.key === 'school-district')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  /** The office's power rows, each with the citation of the entry row whose quote it carries. */
  function powersOf(slug: string): PowerRow[] {
    const citations = new Map<string, string>();
    for (const key of BOARD_KEYS) {
      for (const p of boardEntry(key).powers) {
        citations.set(`${p.power}|${p.quote}`, p.citation);
      }
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [
        p.power_id,
        p.relevance,
        p.source_url ?? '',
        citations.get(`${p.power_id}|${p.quote ?? ''}`) ?? '',
      ]);
  }

  it('statute powers carry their quotes', () => {
    for (const key of BOARD_KEYS) {
      expect(
        boardEntry(key).powers.map((p): PowerRow => [
          p.power,
          p.relevance,
          p.source_url,
          p.citation,
        ]),
        key,
      ).toEqual(BOARD_POWERS);
    }
    expect(boardEntry('school-board').powers.map((p) => p.quote)).toEqual([
      'In each reorganized school district there shall be a school board which shall have the authority to administer and to supervise the free public schools of the reorganized school district and which shall have the authority to determine policy and adopt rules and regulations for the general administration and supervision of the free public schools of the reorganized school district.',
      '(a) Except as specifically provided under this title, before a school board levies or increases a tax under § 1902 of this title, the school board must do all of the following:',
      '(f) “Collective bargaining” means the performance of the mutual obligation of a school employer through its designated representatives and the exclusive bargaining representative to confer and negotiate in good faith with respect to terms and conditions of employment, and to execute a written contract incorporating any agreements reached.',
    ]);
    // Each board office of the saved units carries the three rows with its entry's quotes:
    // Capital, Red Clay Consolidated, Cape Henlopen, Milford and Indian River's five district offices.
    const offices = [CAPITAL, RED_CLAY, CAPE_HENLOPEN, MILFORD, INDIAN_RIVER].flatMap((key) =>
      officesOf(merged, key),
    );
    expect(offices).toHaveLength(9);
    for (const office of offices) {
      expect(office.office_type_id, office.title).toBe('school-board');
      expect(powersOf(office.slug).sort(byPower), office.title).toEqual(
        [...BOARD_POWERS].sort(byPower),
      );
    }
    // § 1064(a): the vocational-technical boards are appointed, so no office and no powers.
    expect(officesOf(merged, POLYTECH)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // § 1052(d): "each school board member is elected for a term of 4 years commencing on July 1
    // following the member's election"; Indian River's own § 1068(f) says the same.
    const general = boardEntry('school-board').term_start;
    expect([general?.value, general?.source_url, general?.citation]).toEqual([
      { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
      SUBCHAPTER_III,
      '14 Del. C. § 1052(d)',
    ]);
    expect(boardEntry('indian-river-school-board').term_start?.citation).toBe(
      '14 Del. C. § 1068(f)',
    );
    // A member elected on 11 May 2027 takes office on 1 July 2027.
    expect(general === null ? null : termStartDate(general.value, 2027)).toBe('2027-07-01');
  });

  it('school and district pay and ceilings', () => {
    // § 1046: "A school board member shall receive no compensation for that member's services."
    for (const key of BOARD_KEYS) {
      expect(boardEntry(key).pay, key).toMatchObject({
        kind: 'none',
        amount_cents: 0,
        source_url: SUBCHAPTER_III,
        citation: '14 Del. C. § 1046',
      });
    }
    const offices = [CAPITAL, RED_CLAY, INDIAN_RIVER, CAPE_HENLOPEN, MILFORD].flatMap((key) =>
      officesOf(merged, key),
    );
    expect(offices).toHaveLength(9);
    for (const office of offices) {
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        office.title,
      ).toEqual(['none', 0, 'year', null, null]);
    }
  });

  it('elects no superintendent, regent, college trustee or state board member', () => {
    // The board appoints each district's superintendent (§ 1091); the Governor appoints the State
    // Board of Education (§ 104(a)) and the Secretary of Education (§ 102(a)(1)); the universities'
    // and the community college's trustees are appointed or chosen by their boards (§§ 5105, 6504,
    // 9103(b)).
    const types = new Set(
      [
        ...template.government_types.flatMap((t) => t.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => o.office_type),
    );
    const expanded = new Set(merged.expand.offices.map((o) => o.office_type_id));
    for (const type of NOT_ELECTED_TYPES) {
      expect([types.has(type), expanded.has(type)], type).toEqual([false, false]);
    }
  });
});
