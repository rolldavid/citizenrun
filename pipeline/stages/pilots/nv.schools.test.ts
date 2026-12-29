// Nevada's school and education boards fragment (D-950): checked alone, and expanded over saved
// units of Clark, Esmeralda and Washoe counties with the family's rules part. Every expected value
// below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { nvRules } from '@citizenrun/rules/states/nv';
import { nvSchoolsPart } from '@citizenrun/rules/states/nv/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'nv');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

const CLARK = 'census:108934'; // 03, Clark County School District
const WASHOE = 'census:108940'; // 03, Washoe County School District
const ESMERALDA = 'census:181131'; // 01, Esmeralda County School District
const STATE = 'state:NV';

const STATE_BOARD_KEYS = [1, 2, 3, 4].map((n) => `state-board-of-education-district-${String(n)}`);
const REGENTS_KEYS = Array.from(
  { length: 13 },
  (_, i) => `board-of-regents-district-${String(i + 1)}`,
);
/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'clark-county-school-district-trustees',
  'washoe-county-school-district-trustees',
  'county-school-board-seven-medium',
  'county-school-board-seven-small',
  'county-school-board-five-small',
  'school-board-placeholder',
  ...STATE_BOARD_KEYS,
  ...REGENTS_KEYS,
]);

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, own: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !own.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !own.trackSets.includes(id)),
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
  scratch = await mkdtemp(join(tmpdir(), 'nv-schools-'));
  const templatePath = join(scratch, 'nv.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'NV',
    holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
    parts: [nvSchoolsPart, stubbedSectionsPart(fragment.template, nvSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The template key of each expanded office, by slug. */
function templateKeyOf(slug: string): string | null {
  return run.expand.officeRefs.find((ref) => ref.slug === slug)?.template_key ?? null;
}

/** This family's offices of a unit, and its placeholder: [office type, title, seats, placeholder]. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKeyOf(o.slug);
      return k === null || OWN_KEYS.has(k);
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

function elections(title: string) {
  return electionsOf(run, officeTitled(title).slug).map((e) => [e.election_date, e.kind, e.party]);
}

describe('NV school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NV' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of [...nvSchoolsPart.schedules]) {
      expect(text.includes(`schedule: '${id}'`), id).toBe(true);
    }
    for (const id of nvSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`), id).toBe(true);
    }
    const named = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      OWN_KEYS.has(entry.key),
    );
    expect(named.map(({ entry }) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    for (const { entry } of named) {
      expect(entry.track_set, entry.key).toBe('nv_school_nonpartisan');
      expect(entry.partisan?.value, entry.key).toBe(false);
    }
  });

  it('the school district type is elected; the superintendent and college boards are not offices', () => {
    const school = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(school?.elected.value).toBe(true);
    expect(school?.elected.citation).toBe('NRS 386.250(1)');
    // Esmeralda is listed as 01 - ELEMENTARY ONLY, the rest 03: one type for all 17.
    expect(school?.school_levels).toBeNull();
    const types = new Set(
      templateOfficeEntries(fragment.template).map(({ entry }) => entry.office_type),
    );
    // The Superintendent of Public Instruction is appointed (NRS 385.150) and the community
    // colleges are the Board of Regents' (NRS 396.020).
    expect(types.has('school-superintendent')).toBe(false);
    expect(types.has('community-college-board')).toBe(false);
  });

  it('school trustees by district', () => {
    // NRS 386.165(1), (2)(a): Clark's seven elected trustees, one per district A to G.
    expect(own(CLARK)).toEqual(
      LETTERS.map((l) => [
        'school-board',
        `Clark County School District Board of Trustees, District ${l}`,
        1,
        false,
      ]),
    );
    // NRS 386.165(3), (5): Washoe's seven, five from fifths and two from halves of the county.
    expect(own(WASHOE)).toEqual(
      LETTERS.map((l) => [
        'school-board',
        `Washoe County School District Board of Trustees, District ${l}`,
        1,
        false,
      ]),
    );
    for (const [unit, title, size] of [
      [CLARK, 'Clark County School District Board of Trustees', 11],
      [WASHOE, 'Washoe County School District Board of Trustees', 7],
    ] as const) {
      const office = officeTitled(`${title}, District B`);
      expect(office.district_key, title).toBe(`parent_fallback:${unit}:district-b`);
      expect(office.body_size, title).toBe(size);
      expect(office.term_years, title).toBe(4);
      expect(office.partisan, title).toBe(false);
      // No stagger group can be written for a by-district board, so no election year is guessed
      // (D-923, D-997 item 8).
      expect(electionsOf(run, office.slug), title).toEqual([]);
      expect(office.seats_up_next, title).toBeNull();
    }
  });

  it('smaller county school districts expand to their statutory seat count, term, start, and pay', () => {
    // NRS 386.120(1)(c): Esmeralda has fewer than 1,000 pupils -> 5 trustees, 4-year staggered
    // terms (3 and 2, NRS 386.160), starting first Monday of January, $250/month (NRS 386.320(1)).
    expect(own(ESMERALDA)).toEqual([
      ['school-board', 'Esmeralda County School District Board of Trustees', 5, false],
    ]);
    const office = officeTitled('Esmeralda County School District Board of Trustees');
    expect(office.district_key).toBe('tiger:unsd:3200150');
    expect(office.body_size).toBe(5);
    expect(office.term_years).toBe(4);
    expect(office.partisan).toBe(false);
    // NRS 293.175(1) and 293.12755: the second Tuesday in June and the November general of each
    // even year in the window: 9 June and 3 November 2026, 13 June and 7 November 2028.
    expect(elections('Esmeralda County School District Board of Trustees')).toEqual([
      ['2026-06-09', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-06-13', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('the filing tracks are the part rules', () => {
    const primary = electionsOf(
      run,
      officeTitled('Esmeralda County School District Board of Trustees').slug,
    ).find((e) => e.election_date === '2028-06-13');
    expect(primary).toBeDefined();
    // 2028: 6 March is the first Monday; 17 March the second Friday after it.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2028-03-06', '2028-03-17']]);
  });

  it('the State Board of Education and the Regents by district statewide', () => {
    const titles = officesOf(run, STATE)
      .filter((o) => OWN_KEYS.has(templateKeyOf(o.slug) ?? ''))
      .map((o) => o.title)
      .sort();
    expect(titles).toEqual(
      [
        ...[1, 2, 3, 4].map((n) => `State Board of Education, District ${String(n)}`),
        ...Array.from({ length: 13 }, (_, i) => `Board of Regents, District ${String(i + 1)}`),
      ].sort(),
    );
    const board = officeTitled('State Board of Education, District 2');
    expect([board.seats, board.body_size, board.term_years, board.partisan]).toEqual([
      1,
      11,
      4,
      false,
    ]);
    expect(board.district_key).toBe('parent_fallback:state:NV:district-2');
    const regent = officeTitled('Board of Regents, District 10');
    expect([regent.seats, regent.body_size, regent.term_years, regent.partisan]).toEqual([
      1,
      13,
      null,
      false,
    ]);
    expect(regent.district_key).toBe('parent_fallback:state:NV:district-10');
  });

  it('elections follow the schedules', () => {
    // NRS 385.021(7)(a) and the 2024 election of all four: 2028.
    expect(elections('State Board of Education, District 3')).toEqual([
      ['2028-06-13', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // NRS 396.040(2): District 2 in 2026 (2002 every six years); District 1 in 2028 under the
    // nine-district text; District 10 in 2026 and never again; District 12 not in the window.
    expect(elections('Board of Regents, District 2')).toEqual([
      ['2026-06-09', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(elections('Board of Regents, District 1')).toEqual([
      ['2028-06-13', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections('Board of Regents, District 10')).toEqual([
      ['2026-06-09', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(elections('Board of Regents, District 12')).toEqual([]);
  });
});

describe('Nevada statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Clark, Esmeralda and Washoe counties and the state.
  const NRS = 'https://www.leg.state.nv.us/NRS/';
  const LARGE_BOARD = [
    'school-governance',
    3,
    'The board of trustees of a school district located in a county whose population is 100,000 or more shall: (a) Employ any person who meets the requirements of this paragraph to serve as the superintendent of schools of the school district.',
    `${NRS}NRS-391.html`,
  ];
  const SMALL_BOARD = [
    'school-governance',
    3,
    'The board of trustees of a school district that is located in a county whose population is less than 100,000 may: (a) Employ any person the board of trustees of the school district determines is qualified to serve as superintendent of schools of the school district.',
    `${NRS}NRS-391.html`,
  ];
  const TEACHERS = [
    'public-employee-bargaining',
    2,
    'Boards of trustees of the school districts in this State may employ legally qualified teachers and other licensed personnel and may determine their salaries and the length of the term of school for which they are employed.',
    `${NRS}NRS-391.html`,
  ];
  const STATE_BOARD = [
    [
      'state-education-policy',
      2,
      'Except as otherwise provided in subsections 2 and 3, the State Board shall prescribe and cause to be enforced the courses of study for the public schools of this State.',
      `${NRS}NRS-385.html`,
    ],
  ];
  const REGENTS = [
    [
      'public-employee-bargaining',
      2,
      'The Board of Regents shall have the power to fix the salaries of the academic staff of the System.',
      `${NRS}NRS-396.html`,
    ],
  ];

  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nvRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'nv'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 120_000);

  function mergedOffice(jurisdictionKey: string, title: string) {
    const office = officesOf(merged, jurisdictionKey).find((o) => o.title === title);
    expect(office, title).toBeDefined();
    return office;
  }

  function powerRows(slug: string | undefined) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? []).map((p) => [
      p.power,
      p.relevance,
      p.quote,
      p.source_url,
    ]);
  }

  function payColumns(jurisdictionKey: string, title: string) {
    const office = mergedOffice(jurisdictionKey, title);
    return [
      office?.pay_kind,
      office?.pay_amount_cents,
      office?.pay_period,
      office?.pay_max_cents,
      office?.pay_max_period,
    ];
  }

  it('statute powers carry their quotes', () => {
    // NRS 391.110(1)(a) for the boards of the two districts in counties of 100,000 or more, and
    // 391.110(5)(a) for the others; NRS 391.120(1) for every board.
    for (const key of [
      'clark-county-school-district-trustees',
      'washoe-county-school-district-trustees',
    ]) {
      expect(listed(key), key).toEqual([LARGE_BOARD, TEACHERS]);
    }
    expect(listed('school-board-placeholder')).toEqual([SMALL_BOARD, TEACHERS]);
    for (const [key, title] of [
      [CLARK, 'Clark County School District Board of Trustees, District A'],
      [WASHOE, 'Washoe County School District Board of Trustees, District G'],
    ] as const) {
      // The expansion writes an office's rows in power id order.
      expect(powerRows(mergedOffice(key, title)?.slug), title).toEqual([TEACHERS, LARGE_BOARD]);
    }
    // Esmeralda is now sized at 5 seats under NRS 386.120(1)(c) and carries its statutory powers;
    // Lander and White Pine (1,000-1,499 pupils) stay on the unsized placeholder with legal_sizes [5, 7].
    const esmeralda = mergedOffice(ESMERALDA, 'Esmeralda County School District Board of Trustees');
    expect(esmeralda?.placeholder).toBe(false);
    expect(esmeralda?.seats).toBe(5);
    expect(powerRows(esmeralda?.slug)).toEqual([TEACHERS, SMALL_BOARD]);
    expect(entries.get('school-board-placeholder')?.legal_sizes?.value).toEqual([5, 7]);
    // NRS 385.114(1): the State Board prescribes the courses of study; the Legislature funds the
    // schools, so the national default's 2 stands.
    for (const key of STATE_BOARD_KEYS) {
      expect(listed(key), key).toEqual(STATE_BOARD);
    }
    expect(powerRows(mergedOffice(STATE, 'State Board of Education, District 2')?.slug)).toEqual(
      STATE_BOARD,
    );
    // NRS 396.280: the Regents fix the academic staff's salaries.
    for (const key of REGENTS_KEYS) {
      expect(listed(key), key).toEqual(REGENTS);
    }
    for (const n of [1, 10, 13]) {
      const title = `Board of Regents, District ${String(n)}`;
      expect(powerRows(mergedOffice(STATE, title)?.slug), title).toEqual(REGENTS);
    }
  });

  it('terms start as the law says', () => {
    // NRS 386.165(7): "commencing on the first Monday of January thereafter next following the
    // election of the trustee", for the districts of more than 25,000 pupils.
    for (const key of [
      'clark-county-school-district-trustees',
      'washoe-county-school-district-trustees',
    ]) {
      const rule = entries.get(key)?.term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(rule?.citation, key).toBe('NRS 386.165(7)');
      if (rule) {
        // 1 January 2027 is a Friday; 1 January 2029 is itself a Monday.
        expect(termStartDate(rule.value, 2026), key).toBe('2027-01-04');
        expect(termStartDate(rule.value, 2028), key).toBe('2029-01-01');
      }
    }
    // Smaller county school districts (13 sized + 2 unsized placeholder) also start on the first
    // Monday of January following election (NRS 386.165(7); NRS 386.300).
    for (const key of [
      'county-school-board-seven-medium',
      'county-school-board-seven-small',
      'county-school-board-five-small',
      'school-board-placeholder',
    ]) {
      const rule = entries.get(key)?.term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      if (rule) {
        expect(termStartDate(rule.value, 2026), key).toBe('2027-01-04');
      }
    }
    // No section read fixes the start for the State Board (NRS 385.021) or the Regents (NRS 396.040).
    for (const key of [...STATE_BOARD_KEYS, ...REGENTS_KEYS]) {
      expect(entries.get(key)?.term_start ?? null, key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // NRS 386.320(3): $750 a month for each trustee in a county of 100,000 or more.
    for (const [key, title] of [
      [CLARK, 'Clark County School District Board of Trustees, District B'],
      [WASHOE, 'Washoe County School District Board of Trustees, District B'],
    ] as const) {
      expect(payColumns(key, title), title).toEqual(['salary', 75000, 'month', null, null]);
    }
    // NRS 386.320(1), (2): $250/month under 20,000 county population (Esmeralda, Humboldt, Lander,
    // White Pine, etc.) and $400/month for 20,000–99,999 (Carson City, Churchill, Douglas, Elko, Lyon, Nye).
    expect(entries.get('county-school-board-seven-medium')?.pay).toMatchObject({
      kind: 'salary',
      amount_cents: 40000,
      period: 'month',
    });
    expect(entries.get('county-school-board-seven-small')?.pay).toMatchObject({
      kind: 'salary',
      amount_cents: 25000,
      period: 'month',
    });
    expect(entries.get('school-board-placeholder')?.pay).toMatchObject({
      kind: 'salary',
      amount_cents: 25000,
      period: 'month',
    });
    expect(payColumns(ESMERALDA, 'Esmeralda County School District Board of Trustees')).toEqual([
      'salary',
      25000,
      'month',
      null,
      null,
    ]);
    // NRS 385.050(1): "not more than $80 per day, as fixed by the State Board": a ceiling, so the
    // entry's pay is the board's own and the office has no pay figure (D-317).
    expect(entries.get('state-board-of-education-district-2')?.pay).toEqual({ local: true });
    expect(payColumns(STATE, 'State Board of Education, District 2')).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    // NRS 396.070(1): $80 for each meeting a Regent attends.
    expect(payColumns(STATE, 'Board of Regents, District 2')).toEqual([
      'per_meeting',
      8000,
      'meeting',
      null,
      null,
    ]);
  });

  it('elected superintendents, regents and township officers', () => {
    // NRS 396.040(1): the Regents by district; the Superintendent of Public Instruction is
    // appointed (NRS 385.150(1)) and each district's superintendent is employed by its board
    // (NRS 391.110), so no superintendent is an office.
    const regents = officesOf(merged, STATE)
      .filter((o) => o.office_type_id === 'university-regent')
      .map((o) => o.title)
      .sort();
    expect(regents).toEqual(
      Array.from({ length: 13 }, (_, i) => `Board of Regents, District ${String(i + 1)}`).sort(),
    );
    expect(
      merged.expand.offices.filter((o) => o.office_type_id === 'school-superintendent'),
    ).toEqual([]);
  });
});
