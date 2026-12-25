// Wisconsin's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Milwaukee, Walworth and Waukesha counties with the family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { wiSchoolsPart } from '@citizenrun/rules/states/wi/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

/** This family's office keys, in the fragment's order. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'milwaukee-board-of-school-directors-at-large',
  'milwaukee-board-of-school-directors-districts',
  'school-board',
  'state-superintendent-of-public-instruction',
]);

const STONE_BANK = 'census:115465'; // Stone Bank School District (Waukesha), level 01
const ARROWHEAD = 'census:115464'; // Arrowhead Union High School District (Waukesha), level 02
const NICOLET = 'census:211166'; // Nicolet Union High School District (Milwaukee), level 02
const WAUKESHA = 'census:183610'; // Waukesha School District, level 03
const MILWAUKEE = 'census:203883'; // Milwaukee Public School District, level 03 (ch. 119)
const WCTC = 'census:136947'; // Waukesha Technical College District, level 04
const WALWORTH_CDEB = 'census:115037'; // Walworth County Children With Disabilities Education Board
const STATE = 'state:WI';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let rules: StateRules;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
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
  scratch = await mkdtemp(join(tmpdir(), 'wi-schools-'));
  const templatePath = join(scratch, 'wi.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiSchoolsPart, stubbedSectionsPart(fragment.template, wiSchoolsPart)],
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

function electionDates(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

describe('WI school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'WI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key)).toEqual([...OWN_KEYS]);
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...wiSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))]).toEqual(wiSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels]),
    ).toEqual([
      [
        'school-district',
        true,
        ['01 - ELEMENTARY ONLY', '02 - SECONDARY ONLY', '03 - ELEMENTARY AND SECONDARY'],
      ],
      ['technical-college-district', false, ['04 - POST-SECONDARY']],
      [
        'children-with-disabilities-education-board',
        false,
        ['05 - SPECIAL OR VOCATIONAL EDUCATION'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // A common, union high or unified board sets its own size (120.01, 120.41): seat_count_known
    // is false while statutory powers, eligibility, and term metadata still attach.
    expect(own(STONE_BANK)).toEqual([
      ['school-board', 'Stone Bank School District School Board', 1, false],
    ]);
    expect(own(ARROWHEAD)).toEqual([
      ['school-board', 'Arrowhead Union High School District School Board', 1, false],
    ]);
    expect(own(NICOLET)).toEqual([
      ['school-board', 'Nicolet Union High School District School Board', 1, false],
    ]);
    expect(own(WAUKESHA)).toEqual([
      ['school-board', 'Waukesha School District School Board', 1, false],
    ]);
    // Milwaukee: one member at large and eight from election districts (119.08(1)(a)); no
    // placeholder beside them.
    expect(own(MILWAUKEE)).toEqual([
      ['school-board', 'Milwaukee School District Board of School Directors, At Large', 1, false],
      ...[1, 2, 3, 4, 5, 6, 7, 8].map(
        (n) =>
          [
            'school-board',
            `Milwaukee School District Board of School Directors, District ${String(n)}`,
            1,
            false,
          ] as const,
      ),
    ]);
    // Appointed boards: a technical college district (38.10(1)) and a county children with
    // disabilities education board (115.817(3)(a)) have no office and no placeholder.
    expect(own(WCTC)).toEqual([]);
    expect(own(WALWORTH_CDEB)).toEqual([]);
    // The State Superintendent, elected statewide (Wis. Const. art. X, sec. 1).
    expect(own(STATE)).toEqual([
      ['state-education-board', 'State Superintendent of Public Instruction', 1, false],
    ]);
    const atLarge = officeTitled('Milwaukee School District Board of School Directors, At Large');
    expect(atLarge.term_years).toBe(4);
    expect(atLarge.body_size).toBe(9);
    expect(atLarge.partisan).toBe(false);
    const superintendent = officeTitled('State Superintendent of Public Instruction');
    expect(superintendent.term_years).toBe(4);
    expect(superintendent.partisan).toBe(false);
    const board = officeTitled('Waukesha School District School Board');
    expect(board.term_years).toBe(3);
    expect(board.body_size).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 2026-12-14 (2025-11-09) to 1,095 days after
    // (2029-12-13): the spring elections of 2026 to 2029, the first Tuesday in April (5.02(21)).
    for (const title of [
      'Stone Bank School District School Board',
      'Nicolet Union High School District School Board',
      'Waukesha School District School Board',
    ]) {
      expect(electionDates(title), title).toEqual([
        ['2026-04-07', 'general', null],
        ['2027-04-06', 'general', null],
        ['2028-04-04', 'general', null],
        ['2029-04-03', 'general', null],
      ]);
    }
    // 1917 and every fourth year (8.25(4)(a)): 2025 is before the window, 2029 in it.
    expect(electionDates('State Superintendent of Public Instruction')).toEqual([
      ['2029-04-03', 'general', null],
    ]);
    // Four-year terms elected at a yearly spring election, with no source for which seats are up
    // which year (D-923): no election.
    expect(electionDates('Milwaukee School District Board of School Directors, At Large')).toEqual(
      [],
    );
    expect(
      electionDates('Milwaukee School District Board of School Directors, District 1'),
    ).toEqual([]);
  });

  it('the 2027 window comes from the part', () => {
    // The declaration is due at 5 p.m. with the school district clerk. The notice does not
    // confirm that nomination papers are required for Nicolet in 2027 (120.06(6)(b)2.).
    const office = officeTitled('Nicolet Union High School District School Board');
    const election = electionsOf(run, office.slug).find((e) => e.election_date === '2027-04-06');
    expect(election).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(
      tracks.map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.where_to_file,
      ]),
    ).toEqual([
      ['nonpartisan', null, '2027-01-05', '17:00', null, null, 'the school district clerk'],
    ]);
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row is written by hand from the Wisconsin Statutes and Constitution as the
// Legislative Reference Bureau publishes each section.
const MERGED = join(repoRoot(), 'data', 'templates', 'wi');
const STAT = 'https://docs.legis.wisconsin.gov/document/statutes/';
const CONSTITUTION = 'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string, quote: string];

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** 66.1105 (4m) (a): the school district chooses one member of a tax incremental district's joint review board. */
const JOINT_REVIEW_BOARD: PowerRow = [
  'school-tax-abatements',
  1,
  `${STAT}66.1105(4m)`,
  'the board shall consist of one representative chosen by the school district that has power to levy taxes on the property within the tax incremental district',
];

/** Milwaukee's board of school directors (ch. 119). */
const MILWAUKEE_POWERS: readonly PowerRow[] = byPower([
  [
    'school-governance',
    3,
    `${STAT}119.16`,
    'The board shall have the possession, care, control and management of the schools, facilities, operations, property and affairs of the school district.',
  ],
  [
    'property-tax-levy',
    2,
    `${STAT}119.46`,
    'The common council shall levy and collect a tax upon all the property subject to taxation in the city, which shall be equal to the amount of money required by the board for the purposes set forth in this subsection, at the same time and in the same manner as other taxes are levied and collected.',
  ],
  [
    'public-employee-bargaining',
    2,
    `${STAT}119.18`,
    'Subject to ss. 63.18 to 63.53 when applicable, the board may employ and determine the qualifications, duties and compensation of any persons as are required in the operation and management of the schools.',
  ],
  JOINT_REVIEW_BOARD,
]);

/** Every other school board: common and union high (subch. I of ch. 120) and unified (120.44 (2)). */
const BOARD_POWERS: readonly PowerRow[] = byPower([
  [
    'school-governance',
    3,
    `${STAT}118.24`,
    'A school board may employ a school district administrator, a business manager and school principals and assistants to such persons.',
  ],
  [
    'property-tax-levy',
    2,
    `${STAT}120.12`,
    'Annually on or before November 1, determine the amount necessary to be raised to operate and maintain the schools of the school district and public library facilities operated by the school district under s. 43.52, if the annual meeting has not voted a tax sufficient for such purposes for the school year.',
  ],
  [
    'public-employee-bargaining',
    2,
    `${STAT}120.12`,
    'If collectively bargaining with employees of the school district, determine the maximum total base wages expenditure that is subject to collective bargaining under s. 111.70 (4) (mb) 2., calculating the consumer price index change using the method the department of revenue uses under s. 73.03 (68).',
  ],
  JOINT_REVIEW_BOARD,
]);

/** Wis. Const. art. X, sec. 1: supervision shared with the officers the legislature directs. */
const SUPERINTENDENT_POWERS: readonly PowerRow[] = [
  [
    'state-education-policy',
    2,
    `${CONSTITUTION}X,1`,
    'The supervision of public instruction shall be vested in a state superintendent and such other officers as the legislature shall direct;',
  ],
];

const MILWAUKEE_KEYS: readonly string[] = [
  'milwaukee-board-of-school-directors-at-large',
  'milwaukee-board-of-school-directors-districts',
];
const SUPERINTENDENT_KEY = 'state-superintendent-of-public-instruction';

/** The offices of the saved units this pass checks: Milwaukee's two kinds, three other boards. */
const MILWAUKEE_OFFICES: readonly string[] = [
  'Milwaukee School District Board of School Directors, At Large',
  'Milwaukee School District Board of School Directors, District 1',
  'Milwaukee School District Board of School Directors, District 8',
];
const BOARD_OFFICES: readonly string[] = [
  'Stone Bank School District School Board',
  'Arrowhead Union High School District School Board',
  'Waukesha School District School Board',
];

/** The school and education office types no Wisconsin voter elects. */
const NOT_ELECTED: readonly string[] = [
  'community-college-board',
  'school-superintendent',
  'university-regent',
];

describe('Wisconsin statute pass, school', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: wiRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((entry) => entry.key === key);
    expect(found, key).toHaveLength(1);
    const [entry] = found;
    if (entry === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return entry;
  }

  function entryPowers(entry: OfficeEntry): PowerRow[] {
    return byPower(
      entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote]),
    );
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return office;
  }

  function mergedPowers(title: string): PowerRow[] {
    const slug = mergedOffice(title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '', p.quote ?? '']),
    );
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('Wis. Stat. 66.1105(4m)(a)');
    for (const key of OWN_KEYS) {
      expect(mergedEntry(key).key).toBe(key);
    }
  });

  it('statute powers carry their quotes', () => {
    for (const key of MILWAUKEE_KEYS) {
      expect(entryPowers(mergedEntry(key)), key).toEqual(MILWAUKEE_POWERS);
      expect(
        mergedEntry(key).powers.map((p) => p.citation),
        key,
      ).toEqual([
        'Wis. Stat. 119.16(1m)',
        'Wis. Stat. 119.46(1)',
        'Wis. Stat. 119.18(10)(b)',
        'Wis. Stat. 66.1105(4m)(a)',
      ]);
    }
    expect(entryPowers(mergedEntry('school-board'))).toEqual(BOARD_POWERS);
    expect(mergedEntry('school-board').powers.map((p) => p.citation)).toEqual([
      'Wis. Stat. 118.24(1)',
      'Wis. Stat. 120.12(3)(a)',
      'Wis. Stat. 120.12(4m)',
      'Wis. Stat. 66.1105(4m)(a)',
    ]);
    expect(entryPowers(mergedEntry(SUPERINTENDENT_KEY))).toEqual(SUPERINTENDENT_POWERS);
    // The expanded offices carry the same rows, quote and page included.
    for (const title of MILWAUKEE_OFFICES) {
      expect(mergedPowers(title), title).toEqual(MILWAUKEE_POWERS);
    }
    expect(mergedPowers('State Superintendent of Public Instruction')).toEqual(
      SUPERINTENDENT_POWERS,
    );
  });

  it('an unsized statutory board carries its statute power rows while keeping seat_count_known false', () => {
    expect(mergedEntry('school-board').seat_count_known).toBe(false);
    expect(mergedEntry('school-board').placeholder).not.toBe(true);
    const expected = entryPowers(mergedEntry('school-board'));
    for (const title of BOARD_OFFICES) {
      expect(mergedOffice(title).placeholder, title).toBe(false);
      expect(mergedOffice(title).seat_count_known, title).toBe(false);
      expect(mergedPowers(title), title).toEqual(expected);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // Every school-board default is carried, the abatement row at 1 instead of the default's 2: the
    // district only chooses one member of the joint review board that approves a tax incremental
    // district (66.1105 (4m) (a), (b) 2.).
    const board = defaults.get('school-board');
    expect(board?.get('school-tax-abatements')).toBe(2);
    const defaultIds = [...(board?.keys() ?? [])].sort();
    for (const title of MILWAUKEE_OFFICES) {
      const rows = mergedPowers(title);
      expect(
        rows.map((row) => row[0]),
        title,
      ).toEqual(defaultIds);
      expect(rows.find((row) => row[0] === 'school-tax-abatements')?.[1], title).toBe(1);
    }
    expect(entryPowers(mergedEntry('school-board')).map((row) => row[0])).toEqual(defaultIds);
    // The State Superintendent keeps the default's id and relevance, now with its quote.
    expect(defaults.get('state-education-board')?.get('state-education-policy')).toBe(2);
  });

  it('terms start as the law says', () => {
    // 120.06 (4) (the wave's): a board member elected at the spring election takes office on the
    // 4th Monday in April of that year; 120.42 (2) says the same for a unified district.
    const board = mergedEntry('school-board').term_start;
    expect([board?.value, board?.citation, board?.source_url]).toEqual([
      { month: 4, day: null, nth_weekday: { n: 4, weekday: 'mon' }, year_offset: 0 },
      'Wis. Stat. 120.06(4)',
      `${STAT}120.06`,
    ]);
    expect(
      board === null ? null : [termStartDate(board.value, 2027), termStartDate(board.value, 2031)],
    ).toEqual(['2027-04-26', '2031-04-28']);
    // 8.25 (4) (b) 1. (the wave's): the State Superintendent's term commences on the first Monday
    // of July after the spring election.
    const superintendent = mergedEntry(SUPERINTENDENT_KEY).term_start;
    expect(
      superintendent === null
        ? null
        : [termStartDate(superintendent.value, 2029), termStartDate(superintendent.value, 2033)],
    ).toEqual(['2029-07-02', '2033-07-04']);
    // Wis. Stat. 119.10(2) sets Milwaukee's organizational meeting between the 4th Monday in April
    // and the 1st Monday in May (window April 22 to May 7).
    const milwaukeeWindow = {
      kind: 'window',
      not_before: { kind: 'fixed', month: 4, day: 22, year_offset: 0 },
      not_after: { kind: 'fixed', month: 5, day: 7, year_offset: 0 },
    };
    for (const key of MILWAUKEE_KEYS) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(milwaukeeWindow);
      expect(mergedEntry(key).term_start?.citation, key).toBe('Wis. Stat. 119.10(2)');
    }
  });

  it('school and district pay and ceilings', () => {
    // No statute fixes or caps a Wisconsin school board member's pay: the annual meeting votes it
    // in a common or union high school district (120.10 (3)), a unified board fixes it (120.43
    // (3)) and Milwaukee's board sets its own salary (119.12 (3)). Every entry is local and no
    // office carries a statute amount or a maximum.
    for (const key of [...MILWAUKEE_KEYS, 'school-board']) {
      expect(mergedEntry(key).pay, key).toEqual({ local: true });
      expect(mergedEntry(key).pay_range, key).toBeNull();
    }
    for (const title of [...MILWAUKEE_OFFICES, ...BOARD_OFFICES]) {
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
    // The only elected superintendent is the State Superintendent of Public Instruction (art. X,
    // sec. 1; 8.25 (4) (a)), typed as the state education office. A school board employs its
    // district administrator (118.24 (1)), the University of Wisconsin regents are appointed
    // (15.91) and technical college district boards are appointed (38.10 (1)).
    const superintendents = merged.expand.offices
      .filter((o) => o.title === 'State Superintendent of Public Instruction')
      .map((o) => [o.office_type_id, o.seats, o.placeholder]);
    expect(superintendents).toEqual([['state-education-board', 1, false]]);
    const types = new Set(
      templateOfficeEntries(merged.template.template).map(({ entry }) => entry.office_type),
    );
    expect(NOT_ELECTED.filter((type) => types.has(type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => NOT_ELECTED.includes(o.office_type_id))).toEqual([]);
  });
});
