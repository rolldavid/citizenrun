// Michigan's school and education boards fragment (D-950): checked alone and expanded over saved
// units of Wayne County with the family's rules part. Every expected value below is written by hand
// from the fragment, the saved units and the cited sections, never computed by the code under
// test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import { miSchoolsPart } from '@citizenrun/rules/states/mi/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'detroit-community-district-board',
  'utica-community-schools-board',
  'local-school-board-member',
  'community-college-trustees',
  'wayne-county-community-college-trustees',
  'state-board-of-education',
  'university-of-michigan-regents',
  'michigan-state-university-trustees',
  'wayne-state-university-governors',
]);

const DETROIT = 'census:248502'; // Detroit Public Schools Community District, level 03
const RIVER_ROUGE = 'census:106720'; // River Rouge School District, level 03
const SCHOOLCRAFT = 'census:180005'; // Schoolcraft Community College District, level 04
const WCCCD = 'census:180006'; // Wayne County Community College District, level 04
const QUALIFYING = 'census:138597'; // Detroit City School District, level 06 (non-operating)
const STATE = 'state:MI';

const DETROIT_BOARD = 'Detroit Public Schools Community District Board of Education';
const RIVER_ROUGE_BOARD = 'River Rouge School District Board of Education';
const SCHOOLCRAFT_BOARD = 'Schoolcraft Community College District Board of Trustees';
const STATE_BOARD = 'Member of the State Board of Education';
const UM_REGENTS = 'Regent of the University of Michigan';
const MSU_TRUSTEES = 'Trustee of Michigan State University';
const WSU_GOVERNORS = 'Governor of Wayne State University';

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
  scratch = await mkdtemp(join(tmpdir(), 'mi-schools-'));
  const templatePath = join(scratch, 'mi.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'MI',
    holidays: (year) => ({ state: 'MI', year, holidays: federalHolidays(year) }),
    parts: [miSchoolsPart, stubbedSectionsPart(fragment.template, miSchoolsPart)],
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

function elections(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

/**
 * The general November elections in the window (400 days before 2026-12-14, so from 2025-11-09, to
 * 1,095 days after): November 3, 2026 and November 7, 2028 (the Tuesdays after the first Mondays,
 * 2 and 6 November; MCL 168.642c, 168.286, 168.286a).
 */
const GENERALS = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
] as const;

describe('MI school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...miSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...miSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('government_types:local-school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([
      [
        'local-school-district',
        true,
        null,
        ['03 - ELEMENTARY AND SECONDARY', '01 - ELEMENTARY ONLY'],
      ],
      ['community-college-district', true, null, ['04 - POST-SECONDARY']],
      ['qualifying-school-district', false, null, ['06 - NON-OPERATING']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // MCL 380.384(3): Detroit's community district elects 7 members; MCL 389.54(1): a community
    // college district 7 trustees; MCL 389.82(1): Wayne County's 9, one per trustee district.
    expect(own(DETROIT)).toEqual([['school-board', DETROIT_BOARD, 7, false]]);
    expect(own(SCHOOLCRAFT)).toEqual([['community-college-board', SCHOOLCRAFT_BOARD, 7, false]]);
    expect(own(WCCCD)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) =>
          [
            'community-college-board',
            `Wayne County Community College District Board of Trustees, Trustee District ${String(n)}`,
            1,
            false,
          ] as const,
      ),
    );
    // MCL 380.12b(11): the qualifying school district's board was dissolved.
    expect(own(QUALIFYING)).toEqual([]);
    expect(
      own(STATE).filter(
        ([type]) => type === 'state-education-board' || type === 'university-regent',
      ),
    ).toEqual([
      ['university-regent', WSU_GOVERNORS, 8, false],
      ['state-education-board', STATE_BOARD, 8, false],
      ['university-regent', UM_REGENTS, 8, false],
      ['university-regent', MSU_TRUSTEES, 8, false],
    ]);
    const detroit = officeTitled(DETROIT_BOARD);
    expect([
      detroit.body_size,
      detroit.term_years,
      detroit.partisan,
      detroit.seats_up_next,
    ]).toEqual([7, 4, false, null]);
    const schoolcraft = officeTitled(SCHOOLCRAFT_BOARD);
    expect([schoolcraft.body_size, schoolcraft.term_years, schoolcraft.partisan]).toEqual([
      7,
      6,
      false,
    ]);
  });

  it('a unit with no sourced count gets the placeholder entry office', () => {
    // River Rouge's board size is not known: the placeholder entry's office, with its schedule and
    // track set, seats 1 and every act-on field null; Detroit keeps its own entry and gets none.
    expect(own(RIVER_ROUGE)).toEqual([['school-board', RIVER_ROUGE_BOARD, 1, false]]);
    const office = officeTitled(RIVER_ROUGE_BOARD);
    expect([
      office.body_size,
      office.term_years,
      office.partisan,
      office.seats_up_next,
      office.pay_annual_cents,
    ]).toEqual([null, null, false, null, null]);
    expect(
      run.expand.officePowers.filter((p) => p.office_key === office.slug).length,
    ).toBeGreaterThan(0);
    expect(elections(RIVER_ROUGE_BOARD)).toEqual(GENERALS);
    expect(own(DETROIT).filter(([, , , placeholder]) => placeholder)).toEqual([]);
  });

  it('convention offices have only general elections', () => {
    // Two members at every general (MCL 168.286, 168.286a); the conventions nominate, so there is
    // no primary. The next general, 2028, elects group A (first 2020, every 8): 2 seats.
    for (const title of [STATE_BOARD, UM_REGENTS, MSU_TRUSTEES, WSU_GOVERNORS]) {
      expect(elections(title), title).toEqual(GENERALS);
      expect(officeTitled(title).seats_up_next, title).toBe(2);
      expect(officeTitled(title).partisan, title).toBe(true);
    }
  });

  it('elections follow the schedules', () => {
    for (const title of [DETROIT_BOARD, SCHOOLCRAFT_BOARD]) {
      expect(elections(title), title).toEqual(GENERALS);
    }
    // A trustee district's years come only from a result-derived cycle, and the saved units hold
    // no result (D-923).
    for (const n of [1, 9]) {
      expect(
        elections(
          `Wayne County Community College District Board of Trustees, Trustee District ${String(n)}`,
        ),
      ).toEqual([]);
    }
  });

  it('the 2028 filing comes from the part', () => {
    // The fifteenth Tuesday before November 7, 2028 is July 25 (105 days; MCL 168.303); write-ins by
    // the second Friday before, October 27 (MCL 168.737a). A qualifying petition is due on the 110th
    // day before, Thursday July 20 (MCL 168.590c).
    const tracksOf = (title: string) => {
      const election = electionsOf(run, officeTitled(title).slug).find(
        (e) => e.election_date === '2028-11-07',
      );
      expect(election, title).toBeDefined();
      return run.deadlines.tracks
        .filter((t) => t.election_key === election?.source_key)
        .map((t) => [t.track, t.closes_on, t.closes_time])
        .sort();
    };
    expect(tracksOf(RIVER_ROUGE_BOARD)).toEqual([
      ['nonpartisan', '2028-07-25', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
    expect(tracksOf(STATE_BOARD)).toEqual([
      ['independent', '2028-07-20', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units. Every power and pay figure is quoted from the Michigan Compiled Laws or the
// Constitution on the Legislature's site; every expected row is written by hand from those
// sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'mi');
const MCL = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-';
const WCCCD_DISTRICT_1 =
  'Wayne County Community College District Board of Trustees, Trustee District 1';

type CitedPower = readonly [power: string, relevance: number, citation: string, sourceUrl: string];

/** MCL 380.1229(1): the board employs the superintendent; 380.1231(1): it hires and contracts with
 * teachers, the wages stated in each contract, bargained under 1947 PA 336; 380.1223(1): its
 * treasurer invests the district's funds as the board's resolution authorizes. */
const DETROIT_POWERS: readonly CitedPower[] = [
  ['school-governance', 3, 'MCL 380.1229(1)', `${MCL}380-1229`],
  ['public-employee-bargaining', 2, 'MCL 380.1231(1)', `${MCL}380-1231`],
  ['public-fund-investment', 2, 'MCL 380.1223(1)', `${MCL}380-1223`],
];
/** Every other board: the same, with the operating levy capped by MCL 380.1211(1). */
const BOARD_POWERS: readonly CitedPower[] = [
  ['school-governance', 3, 'MCL 380.1229(1)', `${MCL}380-1229`],
  ['property-tax-levy', 2, 'MCL 380.1211(1)', `${MCL}380-1211`],
  ['public-employee-bargaining', 2, 'MCL 380.1231(1)', `${MCL}380-1231`],
  ['public-fund-investment', 2, 'MCL 380.1223(1)', `${MCL}380-1223`],
];
/** Part 2 of the Community College Act, which governs Wayne County's district too (MCL 389.101):
 * the chief executive (389.124(a)), the levy within the electors' rate (389.144(1)), staff and
 * their terms of employment (389.123(d)), the treasurer's investments (389.142(1)). */
const COLLEGE_POWERS: readonly CitedPower[] = [
  ['school-governance', 3, 'MCL 389.124(a)', `${MCL}389-124`],
  ['property-tax-levy', 2, 'MCL 389.144(1)', `${MCL}389-144`],
  ['public-employee-bargaining', 2, 'MCL 389.123(d)', `${MCL}389-123`],
  ['public-fund-investment', 2, 'MCL 389.142(1)', `${MCL}389-142`],
];
/** Const. 1963, art. VIII, § 3: leadership and general supervision, advising the legislature on
 * the money. */
const STATE_BOARD_POWERS: readonly CitedPower[] = [
  ['state-education-policy', 2, 'Mich. Const. 1963, art. VIII, § 3', `${MCL}Article-VIII-3`],
];
/** Each university board fixes its employees' pay under its own act. */
const UNIVERSITY_POWERS: readonly (readonly [title: string, key: string, row: CitedPower])[] = [
  [
    UM_REGENTS,
    'university-of-michigan-regents',
    ['public-employee-bargaining', 2, 'MCL 390.5', `${MCL}390-5`],
  ],
  [
    MSU_TRUSTEES,
    'michigan-state-university-trustees',
    ['public-employee-bargaining', 2, 'MCL 390.107', `${MCL}390-107`],
  ],
  [
    WSU_GOVERNORS,
    'wayne-state-university-governors',
    ['public-employee-bargaining', 2, 'MCL 390.645(2)', `${MCL}390-645`],
  ],
];

describe('Michigan statute pass, school', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: miRules,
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

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return office;
  }

  /** The entry's rows as [power, relevance, citation, page]. */
  function cited(key: string): CitedPower[] {
    return mergedEntry(key).powers.map((p): CitedPower => [
      p.power,
      p.relevance,
      p.citation,
      p.source_url,
    ]);
  }

  /** The expanded office's power rows, sorted by power, as [power, relevance, quote, page]. */
  function officeRows(title: string): (readonly [string, number, string | null, string | null])[] {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  /** The entry's rows in the same form. */
  function entryRows(key: string): (readonly [string, number, string | null, string | null])[] {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    expect(cited('detroit-community-district-board')).toEqual(DETROIT_POWERS);
    expect(cited('utica-community-schools-board')).toEqual(BOARD_POWERS);
    expect(cited('local-school-board-member')).toEqual(BOARD_POWERS);
    expect(cited('community-college-trustees')).toEqual(COLLEGE_POWERS);
    expect(cited('wayne-county-community-college-trustees')).toEqual(COLLEGE_POWERS);
    expect(cited('state-board-of-education')).toEqual(STATE_BOARD_POWERS);
    for (const [, key, row] of UNIVERSITY_POWERS) {
      expect(cited(key), key).toEqual([row]);
    }
    // The expanded offices carry the entry's rows, quote and page included.
    for (const [title, key] of [
      [DETROIT_BOARD, 'detroit-community-district-board'],
      [SCHOOLCRAFT_BOARD, 'community-college-trustees'],
      [WCCCD_DISTRICT_1, 'wayne-county-community-college-trustees'],
      [STATE_BOARD, 'state-board-of-education'],
      ...UNIVERSITY_POWERS.map(([t, k]) => [t, k] as const),
    ] as const) {
      const rows = officeRows(title);
      expect(rows, title).toEqual(entryRows(key));
      expect(rows.length, title).toBeGreaterThan(0);
      for (const [power, , quote] of rows) {
        expect(quote?.length ?? 0, `${title} ${power}`).toBeGreaterThan(0);
      }
    }
    expect(officeRows(DETROIT_BOARD).find(([power]) => power === 'school-governance')?.[2]).toBe(
      'Except as otherwise provided in subsection (4), the board of a school district, other than a school district that was organized as a primary school district during the 1995-1996 school year, or of an intermediate school district shall employ a superintendent of schools, who shall meet the requirements of section 1246.',
    );
    expect(
      officeRows(SCHOOLCRAFT_BOARD).find(([power]) => power === 'property-tax-levy')?.[2],
    ).toBe(
      'The board of trustees of each community college district may levy for the purposes specified as within the power of the board a tax that does not exceed the rate previously or subsequently authorized by the qualified electors of the district or the rate derived through the previous adoption by the electors of the district of former 1955 PA 188, or the rate that is allocated to the community college district in accordance with the property tax limitation act, 1933 PA 62, MCL 211.201 to 211.217a.',
    );
  });

  it("a placeholder board's office takes no powers", () => {
    // PIPE-expand step 2: River Rouge's board is on the placeholder entry, which carries the
    // statute's rows for the day its seats are known; its office has none until then.
    expect(mergedEntry('local-school-board-member').seat_count_known).toBe(false);
    expect(mergedOffice(RIVER_ROUGE_BOARD).placeholder).toBe(false);
    expect(mergedOffice(RIVER_ROUGE_BOARD).seat_count_known).toBe(false);
    expect(officeRows(RIVER_ROUGE_BOARD).length).toBeGreaterThan(0);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The school board's four defaults: governance, bargaining and the levy are carried as the
    // statute grants them; the abatement row is not (a 1974 PA 198 certificate is approved by the
    // city, village or township and granted by the State Tax Commission, MCL 207.559(1), (2)).
    // Detroit's community district has no levy row (MCL 380.386); both boards add the treasurer's
    // investments, which no default names.
    expect([...(defaults.get('school-board')?.entries() ?? [])].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    expect(officeRows(DETROIT_BOARD).map(([power, relevance]) => [power, relevance])).toEqual([
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 2],
      ['school-governance', 3],
    ]);
    // The State Board keeps the default's id and relevance, now with its quote.
    expect(defaults.get('state-education-board')?.get('state-education-policy')).toBe(2);
    expect(officeRows(STATE_BOARD).map(([power, relevance]) => [power, relevance])).toEqual([
      ['state-education-policy', 2],
    ]);
    // A community college board and a university board have no defaults (no type row).
    expect(defaults.get('community-college-board')).toBeUndefined();
    expect(defaults.get('university-regent')).toBeUndefined();
  });

  it('terms start as the law says', () => {
    // MCL 380.384(6) (the wave's): Detroit's board members' terms begin on January 1 following the
    // election; MCL 168.289 (the wave's): the State Board's and the university boards' at noon on
    // January 1 next following.
    const detroit = mergedEntry('detroit-community-district-board').term_start;
    expect([detroit?.value, detroit?.citation, detroit?.source_url]).toEqual([
      { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      'MCL 380.384(6)',
      `${MCL}380-384`,
    ]);
    expect(detroit === null ? null : termStartDate(detroit.value, 2028)).toBe('2029-01-01');
    for (const key of [
      'state-board-of-education',
      'university-of-michigan-regents',
      'michigan-state-university-trustees',
      'wayne-state-university-governors',
    ]) {
      const start = mergedEntry(key).term_start;
      expect([start?.citation, start?.source_url], key).toEqual(['MCL 168.289', `${MCL}168-289`]);
      expect(start === null ? null : termStartDate(start.value, 2026), key).toBe('2027-01-01');
    }
    const college = mergedEntry('wayne-county-community-college-trustees').term_start;
    expect([
      college?.citation,
      college === null ? null : termStartDate(college.value, 2028),
    ]).toEqual(['MCL 389.83(3)', '2029-01-01']);
  });

  it('school and district pay and ceilings', () => {
    const pay = (title: string) => {
      const office = mergedOffice(title);
      return [
        office.pay_kind,
        office.pay_amount_cents,
        office.pay_period,
        office.pay_max_cents,
        office.pay_max_period,
      ];
    };
    // MCL 389.112: no trustee but the board's secretary and treasurer may be paid; no maximum.
    for (const title of [SCHOOLCRAFT_BOARD, WCCCD_DISTRICT_1]) {
      expect(pay(title), title).toEqual(['none', 0, 'year', null, null]);
    }
    expect(mergedEntry('community-college-trustees').pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: `${MCL}389-112`,
      quote:
        'No member of the board of trustees except the secretary and treasurer may receive any compensation for any services rendered the district.',
      citation: 'MCL 389.112',
    });
    // School board member pay is left to the district (`{ local: true }`), so Detroit's board and
    // the placeholder entry's office carry no fixed amount or ceiling.
    for (const title of [DETROIT_BOARD, RIVER_ROUGE_BOARD]) {
      expect(pay(title), title).toEqual([null, null, null, null, null]);
    }
    expect(mergedEntry('detroit-community-district-board').pay).toEqual({ local: true });
    expect(mergedEntry('local-school-board-member').pay).toEqual({ local: true });
    // MCL 390.22 (reimbursement of actual and necessary expenses only; no salary), 390.103 and
    // 390.644: all three statewide university boards serve without compensation.
    for (const title of [UM_REGENTS, MSU_TRUSTEES, WSU_GOVERNORS]) {
      expect(pay(title), title).toEqual(['none', 0, 'year', null, null]);
    }
    expect(mergedEntry('university-of-michigan-regents').pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: `${MCL}390-22`,
      quote:
        'The regents and visitors of the university shall each receive pay for the actual and necessary expenses incurred by them in the performance of their duties, which shall be paid out of the university interest fund.',
      citation: 'MCL 390.22 (reimbursement of actual and necessary expenses only; no salary)',
    });
  });

  it('elected superintendents, regents and township officers', () => {
    // Const. 1963, art. VIII, § 5: the three boards the voters elect, eight members each, as
    // statewide offices of the regent type.
    expect(
      [UM_REGENTS, MSU_TRUSTEES, WSU_GOVERNORS].map((title) => {
        const office = mergedOffice(title);
        return [office.office_type_id, office.title, office.seats, office.placeholder];
      }),
    ).toEqual([
      ['university-regent', UM_REGENTS, 8, false],
      ['university-regent', MSU_TRUSTEES, 8, false],
      ['university-regent', WSU_GOVERNORS, 8, false],
    ]);
    // MCL 380.1229(1): every board employs its superintendent, and art. VIII, § 3 has the State
    // Board appoint the Superintendent of Public Instruction, so no superintendent is elected.
    // Township officers are the municipal family's.
    const types = new Set(
      templateOfficeEntries(merged.template.template).map(({ entry }) => entry.office_type),
    );
    expect(types.has('school-superintendent')).toBe(false);
    expect(
      merged.expand.offices.filter((o) => o.office_type_id === 'school-superintendent'),
    ).toEqual([]);
  });
});
