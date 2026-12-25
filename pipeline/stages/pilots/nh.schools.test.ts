// New Hampshire's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of Belknap, Grafton, Merrimack and Strafford counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nhRules } from '@citizenrun/rules/states/nh';
import { nhSchoolsPart } from '@citizenrun/rules/states/nh/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh', 'schools');
const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');

const ALTON = 'census:181136'; // Alton School District (Belknap)
const GILFORD = 'census:210586'; // Gilford School District (Belknap)
const BARRINGTON = 'census:109030'; // Barrington School District (Strafford)
const BOW = 'census:212824'; // Bow School District (Merrimack)
const HANOVER = 'census:181162'; // Hanover School District (Grafton)
const OYSTER_RIVER = 'census:188409'; // Oyster River Cooperative School District (Strafford)
const SHAKER = 'census:130800'; // Shaker Regional School District (Belknap)
const MERRIMACK_VALLEY = 'census:188408'; // Merrimack Valley School District (Merrimack)
const LACONIA = 'census:186515'; // Laconia School District (Belknap)
const DOVER = 'census:117571'; // Dover School District (Strafford)
const CONCORD = 'census:181188'; // Concord School District (Merrimack)
const DRESDEN = 'census:181172'; // Dresden School District (Grafton)
const PASQUANEY = 'census:253002'; // Pasquaney School District (sau 108) (Grafton)

const REGULAR = [
  [ALTON, 'Alton'],
  [GILFORD, 'Gilford'],
  [BARRINGTON, 'Barrington'],
  [BOW, 'Bow'],
  [HANOVER, 'Hanover'],
] as const;

/** The second Tuesdays in March in the window of 400 days before and 1,095 days after TODAY. */
const MARCH = ['2026-03-10', '2027-03-09', '2028-03-14', '2029-03-13'];

let fragment: FragmentTemplate;
let units: PilotUnits;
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

const holidays = (year: number) => ({ state: 'NH', year, holidays: federalHolidays(year) });

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'nh-schools-'));
  const templatePath = join(scratch, 'nh.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'NH', holidays, parts: [nhSchoolsPart] });
  const rules = composeStateRules({
    state: 'NH',
    holidays,
    parts: [nhSchoolsPart, stubbedSectionsPart(fragment.template, own)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** A unit's offices: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

type FragmentOffices = {
  government_types: readonly { key: string; offices: readonly OfficeEntry[] }[];
};

async function fragmentOffices(): Promise<readonly OfficeEntry[]> {
  const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
  return mine.government_types.flatMap((type) => type.offices);
}

function dates(key: string): readonly (readonly [string, string, string | null])[] {
  const [office] = officesOf(run, key);
  return electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]);
}

type SavedUnit = { readonly key: string; readonly kind: string; readonly name: string };

describe('NH school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NH' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const offices = await fragmentOffices();
    expect(new Set(offices.map((o) => o.schedule))).toEqual(new Set(nhSchoolsPart.schedules));
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set(nhSchoolsPart.trackSets));
    // Counted bodies: the default board of three (RSA 671:4) and Oyster River's seven (its Policy
    // BB); the boards that articles of agreement or charters size are placeholder entries.
    expect(
      offices.map((o) => [o.key, o.placeholder ?? false, o.seats.count?.value ?? null]),
    ).toEqual([
      ['school-board', false, 3],
      ['oyster-river-cooperative-school-board', false, 7],
      ['cooperative-school-board', true, null],
      ['city-school-board', true, null],
      ['interstate-school-board', true, null],
    ]);
  });

  it('no statewide education office is written', async () => {
    // The State Board of Education is appointed by the governor and council (RSA 21-N:10, III), the
    // commissioner by the governor (RSA 21-N:3, I), the trustees of the University System and the
    // Community College System are ex officio, appointed or alumni-elected (RSA 187-A:13, 188-F:4).
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<
      string,
      unknown
    >;
    expect(Object.keys(mine).sort()).toEqual(['government_types', 'schema_version', 'state']);
  });

  it('each saved unit expands to its offices', () => {
    // A school district that is not a cooperative: three members (RSA 671:4).
    for (const [key, name] of REGULAR) {
      expect(own(key), name).toEqual([
        ['school-board', `${name} School District School Board`, 3, false],
      ]);
    }
    // Oyster River's seven voting members (its Policy BB).
    expect(own(OYSTER_RIVER)).toEqual([
      ['school-board', 'Oyster River Cooperative School District School Board', 7, false],
    ]);
    // Boards their articles of agreement or charters size: the entry's placeholder office.
    expect(own(SHAKER)).toEqual([
      ['school-board', 'Shaker Regional School District School Board', 1, true],
    ]);
    expect(own(MERRIMACK_VALLEY)).toEqual([
      ['school-board', 'Merrimack Valley School District School Board', 1, true],
    ]);
    expect(own(LACONIA)).toEqual([
      ['school-board', 'Laconia School District Board of Education', 1, true],
    ]);
    expect(own(DOVER)).toEqual([
      ['school-board', 'Dover School District Board of Education', 1, true],
    ]);
    expect(own(CONCORD)).toEqual([
      ['school-board', 'Concord School District Board of Education', 1, true],
    ]);
    expect(own(DRESDEN)).toEqual([['school-board', 'Dresden School District Board', 1, true]]);
    // A district no entry names: the unit's placeholder of PIPE-expand step 3.
    expect(own(PASQUANEY)).toEqual([
      ['school-board', 'Pasquaney School District (sau 108)', 1, true],
    ]);
  });

  it('a placeholder board carries no act-on value', () => {
    for (const key of [SHAKER, MERRIMACK_VALLEY, LACONIA, DOVER, CONCORD, DRESDEN, PASQUANEY]) {
      for (const office of officesOf(run, key)) {
        expect(office.placeholder, key).toBe(true);
        expect(office.body_size, key).toBeNull();
        expect(office.term_years, key).toBeNull();
        expect(office.partisan, key).toBe(
          key === SHAKER || key === MERRIMACK_VALLEY ? false : null,
        );
        expect(office.pay_annual_cents, key).toBeNull();
      }
    }
  });

  it('elections follow the schedules', () => {
    // The second Tuesday in March (RSA 669:1, I; 40:13, VII): every such day in the window.
    for (const [key] of REGULAR) {
      expect(dates(key), key).toEqual(MARCH.map((date) => [date, 'general', null]));
    }
    expect(dates(OYSTER_RIVER)).toEqual(MARCH.map((date) => [date, 'general', null]));
    // A cooperative's placeholder office keeps its entry's schedule (PIPE-expand step 2): the
    // default March election.
    for (const key of [SHAKER, MERRIMACK_VALLEY]) {
      expect(dates(key), key).toEqual(MARCH.map((date) => [date, 'general', null]));
    }
    // City and interstate districts elect on the date their charters, acts or articles set: no
    // election is computed (D-330). A unit no entry names has no election either.
    for (const key of [LACONIA, DOVER, CONCORD, DRESDEN, PASQUANEY]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), key).toEqual([]);
      }
    }
  });

  it('a school district files declarations in the town filing period', () => {
    // 2027: the seventh Wednesday before Tuesday 9 March is 20 January and the period ends on
    // Friday 29 January, before 5 o'clock (RSA 671:19, 669:19, 652:20).
    const [office] = officesOf(run, ALTON);
    const election = electionsOf(run, office?.slug ?? '').find(
      (e) => e.election_date === '2027-03-09',
    );
    expect(election).toBeDefined();
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-01-20', '2027-01-29', '17:00']]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every school district of stage 1 (the
    // compact fixture school-units.ndjson): each unit is named by exactly one entry, except the two
    // no entry can place, which take PIPE-expand step 3's placeholder office (family record).
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const saved = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as SavedUnit);
    expect(saved).toHaveLength(177);
    const offices = await fragmentOffices();
    const counts = new Map<string, number>();
    const unplaced: string[] = [];
    for (const unit of saved) {
      expect(unit.kind).toBe('school_district');
      const applying = offices.filter((entry, j) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, null),
      );
      expect(applying.length, unit.name).toBeLessThanOrEqual(1);
      const [entry] = applying;
      if (entry === undefined) {
        unplaced.push(unit.name);
      } else {
        counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
      }
    }
    expect(unplaced.sort()).toEqual([
      'Coos County School District',
      'Pasquaney School District (sau 108)',
    ]);
    expect(Object.fromEntries(counts)).toEqual({
      'school-board': 132,
      'oyster-river-cooperative-school-board': 1,
      'cooperative-school-board': 31,
      'city-school-board': 10,
      'interstate-school-board': 1,
    });
  });
});

// The statute pass (D-942): the merged folder data/templates/nh/ expanded with the registered
// module over the same saved units. Every expected value is written by hand from the section the
// fragment cites, read on the General Court's RSA pages.
const rsa = (path: string): string => `https://gc.nh.gov/rsa/html/${path}`;

/** A power row as [power id, relevance, source_url, citation]. */
type PowerRow = readonly [power: string, relevance: number, sourceUrl: string, citation: string];

/** An office's or an entry's power row as [power id, relevance, quote, source_url]. */
type QuotedRow = readonly [
  power: string,
  relevance: number,
  quote: string | null,
  url: string | null,
];

const BARGAINING: PowerRow = [
  'public-employee-bargaining',
  2,
  rsa('XXIII/273-A/273-A-1.htm'),
  'RSA 273-A:1, II',
];

/**
 * A school district's board: it governs instruction in its schools (RSA 189:1-a, II), states the
 * sums the district must raise, which the district's voters appropriate (RSA 198:4, 197:1), and is
 * the board of the public employer whose cost items go to the voters (RSA 273-A:1, II; 273-A:3, II).
 */
const REGULAR_POWERS: readonly PowerRow[] = [
  ['school-governance', 3, rsa('XV/189/189-mrg.htm'), 'RSA 189:1-a, II'],
  ['property-tax-levy', 2, rsa('XV/198/198-mrg.htm'), 'RSA 198:4'],
  BARGAINING,
];

/** A cooperative district's board: RSA 189's powers by RSA 195:5, and its budget by RSA 195:12. */
const COOPERATIVE_POWERS: readonly PowerRow[] = [
  ['school-governance', 3, rsa('XV/195/195-mrg.htm'), 'RSA 195:5'],
  ['property-tax-levy', 2, rsa('XV/195/195-mrg.htm'), 'RSA 195:12'],
  BARGAINING,
];

const BARGAINING_QUOTE =
  '"Board of the public employer" means the executive body of the public employer, such as the city council, board of selectmen, the school board or the county commissioners.';

/** The school and education office types no New Hampshire voter elects. */
const NOT_ELECTED_TYPES = [
  'community-college-board',
  'school-superintendent',
  'state-education-board',
  'university-regent',
];

const byId = <T extends readonly unknown[]>(a: T, b: T): number =>
  String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

describe('New Hampshire statute pass, school', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'nh');
  let template: StateTemplate;
  let merged: PilotRun;

  beforeAll(async () => {
    template = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/nh'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nhRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function schoolEntries(): OfficeEntry[] {
    return template.government_types
      .filter((t) => t.key === 'school-district')
      .flatMap((t) => t.offices);
  }

  function entry(key: string): OfficeEntry {
    const found = schoolEntries().filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  const rowsOf = (e: OfficeEntry): PowerRow[] =>
    e.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.citation]);

  /** The one office of a saved unit. */
  function officeOf(unit: string): ReturnType<typeof officesOf>[number] {
    const found = officesOf(merged, unit);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office of ${unit}, got ${String(found.length)}`);
    }
    return only;
  }

  /** An office's power rows, by power id (the expansion's order). */
  function officeRows(unit: string): QuotedRow[] {
    const slug = officeOf(unit).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): QuotedRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byId);
  }

  it('statute powers carry their quotes', () => {
    expect(rowsOf(entry('school-board'))).toEqual(REGULAR_POWERS);
    expect(rowsOf(entry('oyster-river-cooperative-school-board'))).toEqual(COOPERATIVE_POWERS);
    expect(rowsOf(entry('cooperative-school-board'))).toEqual(COOPERATIVE_POWERS);
    // Each counted board's office carries the rows of its entry, each with the quote and page.
    const regular: QuotedRow[] = [
      [
        'property-tax-levy',
        2,
        'The school board of each district in its annual report shall state in detail the additional sums of money, if any, which will be required during the ensuing fiscal year for the support of the public schools',
        rsa('XV/198/198-mrg.htm'),
      ],
      ['public-employee-bargaining', 2, BARGAINING_QUOTE, rsa('XXIII/273-A/273-A-1.htm')],
      [
        'school-governance',
        3,
        'Elected school boards shall be responsible for establishing the structure, accountability, advocacy, and delivery of instruction in each school operated and governed in its district.',
        rsa('XV/189/189-mrg.htm'),
      ],
    ];
    for (const [key, name] of REGULAR) {
      expect(officeOf(key).office_type_id, name).toBe('school-board');
      expect(officeRows(key), name).toEqual(regular);
    }
    expect(officeRows(OYSTER_RIVER)).toEqual([
      [
        'property-tax-levy',
        2,
        'At least 30 days prior to the annual meeting, the cooperative school board shall prepare a budget for the ensuing year',
        rsa('XV/195/195-mrg.htm'),
      ],
      ['public-employee-bargaining', 2, BARGAINING_QUOTE, rsa('XXIII/273-A/273-A-1.htm')],
      [
        'school-governance',
        3,
        'The cooperative school board shall have the same powers and duties as school boards in school districts as prescribed by RSA 189',
        rsa('XV/195/195-mrg.htm'),
      ],
    ]);
    // The city and interstate boards carry the general statutory school-board powers in the
    // template, while their expanded placeholder offices have no powers (PIPE-expand step 2).
    const placeholderPowers = [
      {
        power: 'school-governance',
        relevance: 3,
        source_url: rsa('XV/189/189-mrg.htm'),
        quote:
          'Elected school boards shall be responsible for establishing the structure, accountability, advocacy, and delivery of instruction in each school operated and governed in its district.',
        citation: 'RSA 189:1-a, II',
      },
      {
        power: 'property-tax-levy',
        relevance: 2,
        source_url: rsa('XV/198/198-mrg.htm'),
        quote:
          'The school board of each district in its annual report shall state in detail the additional sums of money, if any, which will be required during the ensuing fiscal year for the support of the public schools',
        citation: 'RSA 198:4',
      },
      {
        power: 'public-employee-bargaining',
        relevance: 2,
        source_url: rsa('XXIII/273-A/273-A-1.htm'),
        quote: BARGAINING_QUOTE,
        citation: 'RSA 273-A:1, II',
      },
    ];
    for (const key of ['city-school-board', 'interstate-school-board']) {
      expect(entry(key).powers, key).toEqual(placeholderPowers);
    }
    for (const key of [SHAKER, MERRIMACK_VALLEY, LACONIA, DOVER, CONCORD, DRESDEN]) {
      expect(officeOf(key).placeholder, key).toBe(true);
      expect(officeRows(key), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // RSA 671:3 starts elected school district officers on election and qualification (0-to-30-day
    // window); placeholder cooperative, city, and interstate entries stay null.
    const schoolWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 30 },
    };
    expect(schoolEntries().map((e) => [e.key, e.term_start?.value ?? null])).toEqual([
      ['school-board', schoolWindow],
      ['oyster-river-cooperative-school-board', schoolWindow],
      ['cooperative-school-board', null],
      ['city-school-board', null],
      ['interstate-school-board', null],
    ]);
  });

  it('school and district pay and ceilings', () => {
    // RSA 194:10: "At its annual meeting each school district shall determine the salaries of its
    // school board"; RSA 195:4, V: a cooperative's members serve "with or without remuneration as
    // the district shall determine". No statute fixes an amount or a maximum.
    expect(schoolEntries().map((e) => [e.key, e.pay, e.pay_range])).toEqual([
      ['school-board', { local: true }, null],
      ['oyster-river-cooperative-school-board', { local: true }, null],
      ['cooperative-school-board', { local: true }, null],
      ['city-school-board', { local: true }, null],
      ['interstate-school-board', { local: true }, null],
    ]);
    for (const key of [...REGULAR.map(([k]) => k), OYSTER_RIVER]) {
      const office = officeOf(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual([null, null, null, null, null]);
    }
  });

  it('elects no superintendent, regent, college trustee or state board member', () => {
    // The governor appoints the commissioner (RSA 21-N:3, I) and, with the council, the State Board
    // of Education (RSA 21-N:10, III); each school administrative unit's board removes its
    // superintendents (RSA 194-C:5, III); the University System's trustees are ex officio,
    // appointed or elected by the alumni (RSA 187-A:13), and the Community College System's are
    // appointed or ex officio (RSA 188-F:4).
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
