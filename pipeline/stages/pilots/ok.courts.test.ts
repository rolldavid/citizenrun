// Oklahoma's courts fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Oklahoma County (40109, Judicial District No. 7), Tulsa County (40143, District
// No. 14 with Pawnee County), Cleveland County (40027, District No. 21 with Garvin and McClain) and
// Cimarron County (40025, District No. 1 with Beaver, Texas and Harper) and the state's own row,
// with the courts part composed alone on the federal holiday list. The appellate seats and the
// district judges elected by more than one county are statewide entries, the second on their
// judicial districts' county unions; the district judges of a one-county district and every
// county's associate district judge are extension entries of the county type. Every expected value
// is written by hand from the fragment, the cited sections and the 2026 filing packets; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { okRules } from '@citizenrun/rules/states/ok';
import {
  OK_COURT_DISTRICT,
  OK_COURT_RETENTION,
  okCourtsPart,
} from '@citizenrun/rules/states/ok/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'courts');

const OKLAHOMA_COUNTY = 'census:193931';
const TULSA_COUNTY = 'census:193932';
const CLEVELAND_COUNTY = 'census:225362';
const CIMARRON_COUNTY = 'census:173324';
const STATE = 'state:OK';
const COUNTIES: readonly [string, string, string][] = [
  [OKLAHOMA_COUNTY, 'Oklahoma County', '40109'],
  [TULSA_COUNTY, 'Tulsa County', '40143'],
  [CLEVELAND_COUNTY, 'Cleveland County', '40027'],
  [CIMARRON_COUNTY, 'Cimarron County', '40025'],
];

const HOLIDAYS = (year: number) => ({ state: 'OK', year, holidays: federalHolidays(year) });
const COURT_TYPES: readonly string[] = FAMILY_OFFICE_TYPES.courts;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      okCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      okCourtsPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragmentText: string;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'OK',
    holidays: HOLIDAYS,
    parts: [okCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ok-courts-'));
  const templatePath = join(scratch, 'ok.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The fragment's entries of this family's types. */
function familyEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.includes(e.office_type));
}

type Row = [string, string, number, string];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** The unit's court offices as [title, office type, seats, district key], by title. */
function courtOffices(unit: string): Row[] {
  return officesOf(run, unit)
    .filter((o) => COURT_TYPES.includes(o.office_type_id))
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.district_key])
    .sort(byTitle);
}

function officeByTitle(unit: string, title: string) {
  const found = officesOf(run, unit).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(unit: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(unit, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// Const. art. VII, § 8(f) and the 2024 Terms of Office: the district courts' judgeships elected in
// 2026 and every four years. The window from 400 days before 14 December 2026 to 1,095 days after
// it holds the 2026 primary (26 O.S. § 1-102) and general, and no 2030 election.
const DISTRICT_2026: [string, string, string | null][] = [
  ['2026-06-16', 'primary', null],
  ['2026-11-03', 'general', null],
];

const STATE_DISTRICT = 'tiger:state:40';

/** The appellate seats, each on the state's own district, worked by hand from the fragment. */
function appellateRows(): Row[] {
  const rows: Row[] = [];
  for (let n = 1; n <= 9; n += 1) {
    rows.push([
      `Justice of the Supreme Court, District ${String(n)}`,
      'state-appellate-judge',
      1,
      STATE_DISTRICT,
    ]);
  }
  for (let n = 1; n <= 5; n += 1) {
    rows.push([
      `Judge of the Court of Criminal Appeals, District ${String(n)}`,
      'state-appellate-judge',
      1,
      STATE_DISTRICT,
    ]);
  }
  for (let d = 1; d <= 6; d += 1) {
    for (const o of [1, 2]) {
      rows.push([
        `Judge of the Court of Civil Appeals, District ${String(d)}, Office ${String(o)}`,
        'state-appellate-judge',
        1,
        STATE_DISTRICT,
      ]);
    }
  }
  return rows;
}

/** The district judges of the captured counties' multi-county districts, on their unions. */
function unionRows(): Row[] {
  const rows: Row[] = [
    ['District Judge, District 1, Office 1', 'trial-judge', 1, 'county_union:OK:court-district-1'],
  ];
  for (const o of [1, 3, 5, 7, 9, 10, 12, 13, 14]) {
    rows.push([
      `District Judge, District 14, Office ${String(o)}`,
      'trial-judge',
      1,
      'county_union:OK:court-district-14',
    ]);
  }
  for (const o of [1, 2, 3, 4, 5]) {
    rows.push([
      `District Judge, District 21, Office ${String(o)}`,
      'trial-judge',
      1,
      'county_union:OK:court-district-21',
    ]);
  }
  return rows;
}

describe('Oklahoma courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'courts', { officeTypeIds }, { state: 'OK' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'OK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = familyEntries();
    // 26 retention seats, 50 district judges on unions, 12 on one county and the associate judges.
    expect(entries).toHaveLength(89);
    expect(new Set(entries.map((e) => e.schedule))).toEqual(
      new Set([OK_COURT_RETENTION, OK_COURT_DISTRICT]),
    );
    expect(new Set(entries.map((e) => e.track_set))).toEqual(
      new Set([OK_COURT_RETENTION, OK_COURT_DISTRICT]),
    );
    for (const e of entries) {
      expect([e.schedule, e.track_set], e.key).toEqual(
        e.office_type === 'state-appellate-judge'
          ? [OK_COURT_RETENTION, OK_COURT_RETENTION]
          : [OK_COURT_DISTRICT, OK_COURT_DISTRICT],
      );
    }
    expect(okCourtsPart.schedules).toEqual([OK_COURT_RETENTION, OK_COURT_DISTRICT]);
    expect(okCourtsPart.trackSets).toEqual([OK_COURT_RETENTION, OK_COURT_DISTRICT]);
    expect(entries.filter((e) => e.placeholder === true)).toEqual([]);
    // Twenty-four judicial district unions, each named court-.
    const sets = fragment.template.county_sets.filter((set) => set.id.startsWith('court-'));
    expect(sets).toHaveLength(24);
    expect(sets.find((set) => set.id === 'court-district-14')?.counties).toEqual([
      '40117',
      '40143',
    ]);
    expect(sets.find((set) => set.id === 'court-district-21')?.counties).toEqual([
      '40027',
      '40049',
      '40087',
    ]);
  });

  it('every judge is elected without party designation and every justice is retained by majority', () => {
    for (const e of familyEntries()) {
      expect(e.partisan?.value, e.key).toBe(false);
      expect(e.wikidata_position, e.key).toBeNull();
      if (e.office_type === 'state-appellate-judge') {
        expect([e.retention?.threshold_pct.value, e.retention?.comparison], e.key).toEqual([
          50,
          'more_than',
        ]);
        expect(e.term_years?.value, e.key).toBe(6);
        expect(e.district, e.key).toBeNull();
        expect(e.roster_url, e.key).toBe(
          'https://oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf',
        );
      } else {
        expect(e.retention, e.key).toBeNull();
        expect(e.term_years?.value, e.key).toBe(4);
        if (e.key === 'associate-district-judge') {
          expect(e.pay, e.key).toBeNull();
        } else {
          expect(e.pay, e.key).toEqual({
            kind: 'salary',
            amount_cents: 16770300,
            period: 'year',
            citation:
              '20 O.S. § 92.1A, version 2(1), Laws 2025 ch. 458 § 4. OMES Oct. 21, 2025, p. 5 and SB 1174 (2026). FY2027 state base.',
            quote:
              '1. A judge of the district court shall receive an annual salary of One Hundred Sixty- seven Thousand Seven Hundred Three Dollars ($167,703.00);',
            source_url: 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os20.pdf#page=656',
          });
        }
      }
      expect(e.term_start?.value, e.key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
    }
  });

  it('each saved unit expands to its offices', () => {
    expect(courtOffices(STATE)).toEqual([...appellateRows(), ...unionRows()].sort(byTitle));
    const oklahoma: Row[] = [
      ...[5, 6, 7, 8, 13, 14, 15].map((o): Row => [
        `District Judge, District 7, Office ${String(o)}`,
        'trial-judge',
        1,
        'tiger:county:40109',
      ]),
      ['Oklahoma County Associate District Judge', 'trial-judge', 1, 'tiger:county:40109'],
    ];
    expect(courtOffices(OKLAHOMA_COUNTY)).toEqual(oklahoma.sort(byTitle));
    for (const [key, county, geoid] of COUNTIES.slice(1)) {
      expect(courtOffices(key), county).toEqual([
        [`${county} Associate District Judge`, 'trial-judge', 1, `tiger:county:${geoid}`],
      ]);
    }
    for (const [key, county] of COUNTIES) {
      expect(
        officesOf(run, key).filter((o) => COURT_TYPES.includes(o.office_type_id) && o.placeholder),
        county,
      ).toEqual([]);
    }
  });

  it('the appellate seats stand for retention in the years their terms end', () => {
    // The 2024 Terms of Office: Supreme Court District 1 next on the ballot in 2026, District 2 in
    // 2028 and District 3 in 2024 (and so 2030, after the window); Court of Civil Appeals District
    // 1, Office 1 in 2026.
    expect(electionDates(STATE, 'Justice of the Supreme Court, District 1')).toEqual([
      ['2026-11-03', 'retention', null],
      ['2032-11-02', 'retention', null],
    ]);
    expect(electionDates(STATE, 'Justice of the Supreme Court, District 2')).toEqual([
      ['2028-11-07', 'retention', null],
    ]);
    expect(electionDates(STATE, 'Justice of the Supreme Court, District 3')).toEqual([
      ['2030-11-05', 'retention', null],
    ]);
    expect(
      electionDates(STATE, 'Judge of the Court of Civil Appeals, District 1, Office 1'),
    ).toEqual([
      ['2026-11-03', 'retention', null],
      ['2032-11-02', 'retention', null],
    ]);
    // A retention question takes no filing track.
    const justice = officeByTitle(STATE, 'Justice of the Supreme Court, District 1');
    for (const election of electionsOf(run, justice.slug)) {
      expect(tracksOf(run, election.source_key)).toEqual([]);
    }
  });

  it('district judges sit on their county unions', () => {
    // 20 O.S. § 92.15a: District No. 14's at-large offices on the Pawnee and Tulsa union, its
    // electoral-division offices held; § 92.22: District No. 21's five on its three counties.
    const office14 = officeByTitle(STATE, 'District Judge, District 14, Office 1');
    expect(office14.district_key).toBe('county_union:OK:court-district-14');
    expect(electionDates(STATE, 'District Judge, District 14, Office 1')).toEqual([
      ...DISTRICT_2026,
      ['2030-06-18', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    for (const o of [2, 4, 6, 8, 11]) {
      expect(
        officesOf(run, STATE).filter(
          (x) => x.title === `District Judge, District 14, Office ${String(o)}`,
        ),
      ).toEqual([]);
    }
    expect(electionDates(STATE, 'District Judge, District 21, Office 2')).toEqual([
      ...DISTRICT_2026,
      ['2030-06-18', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(electionDates(STATE, 'District Judge, District 1, Office 1')).toEqual([
      ...DISTRICT_2026,
      ['2030-06-18', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('elections follow the schedules', () => {
    for (const title of [
      'District Judge, District 7, Office 5',
      'Oklahoma County Associate District Judge',
    ]) {
      expect(electionDates(OKLAHOMA_COUNTY, title), title).toEqual([
        ...DISTRICT_2026,
        ['2030-06-18', 'primary', null],
        ['2030-11-05', 'general', null],
      ]);
    }
    // District No. 7's electoral-division offices (20 O.S. § 92.8a) are held, not expanded.
    for (const o of [1, 2, 3, 4, 9, 10, 11, 12]) {
      expect(
        officesOf(run, OKLAHOMA_COUNTY).filter(
          (x) => x.title === `District Judge, District 7, Office ${String(o)}`,
        ),
      ).toEqual([]);
    }
    const judge = officeByTitle(OKLAHOMA_COUNTY, 'District Judge, District 7, Office 5');
    const primary = electionsOf(run, judge.slug).find((e) => e.kind === 'primary');
    // 26 O.S. § 5-110: 8 a.m. the first Wednesday of April to 5 p.m. the Friday after it, with the
    // State Election Board (§ 5-102), $500 (§ 5-112(A)(2)(g)).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        '2026-04-01',
        '2026-04-03',
        '17:00',
        50_000,
        'The Secretary of the State Election Board',
      ],
    ]);
    const general = electionsOf(run, judge.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '')).toEqual([]);
  });

  it('the judges carry the qualifications of article VII', () => {
    const judge = officeByTitle(CLEVELAND_COUNTY, 'Cleveland County Associate District Judge');
    const rows = judge.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(rows).toContainEqual(['residency', 'an elector of the county when filing']);
    expect(rows).toContainEqual([
      'other',
      'at least two years as a licensed practicing attorney or judge of a court of record in Oklahoma',
    ]);
    const justice = officeByTitle(STATE, 'Justice of the Supreme Court, District 4');
    const justiceRows = justice.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(justiceRows).toContainEqual(['min_age', '30']);
    expect(justiceRows).toContainEqual([
      'residency',
      'resides in Supreme Court Judicial District No. 4 (Congressional District No. 3 as constituted on January 8, 2019)',
    ]);
    // 20 O.S. § 3.1(A)(2): an associate justice's salary.
    expect(justice.pay_annual_cents).toBe(18_561_200);
  });
});

// The statute pass of the courts family, on the merged template (every fragment of
// data/templates/ok) with the state's composed rules, over the same saved units. Every power is
// quoted from the Constitution or the Oklahoma Statutes as the Legislature publishes them; every
// expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
const TITLE = (n: number) =>
  `https://oklegislature.gov/OK_Statutes/CompleteTitles/os${String(n)}.pdf`;
const ARTICLE = (a: string) =>
  `https://www.oklegislature.gov/OK_Statutes/CompleteTitles/oc${a}.pdf`;

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Oklahoma statute pass, court', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: okRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entries of this family's types. */
  function courtEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.includes(e.office_type));
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = courtEntries().filter((e) => e.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one court entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // Okla. Const. art. IX, § 20: an appeal from a Corporation Commission rate order lies to the
  // Supreme Court only; 68 O.S. § 2880.1(C): assessment appeals go on from the district court or
  // the Court of Tax Review to the Supreme Court.
  const SUPREME_COURT: PowerRow[] = [
    ['utility-rates', 2],
    ['assessment-appeals', 2],
  ];
  // 21 O.S. § 701.13(A): every death sentence is reviewed by the Court of Criminal Appeals.
  const CRIMINAL_APPEALS: PowerRow[] = [['bail-and-sentencing', 2]];
  // 22 O.S. § 1105.2(C): each judicial district's bail schedule; 12 O.S. § 1148.1: forcible entry
  // and detainer is the district court's; 68 O.S. § 2880.1(A): appeals from the county board of
  // equalization. 20 O.S. § 91.3: "district judges" includes associate district judges.
  const DISTRICT_COURT: PowerRow[] = [
    ['bail-and-sentencing', 3],
    ['housing-court', 3],
    ['assessment-appeals', 2],
  ];

  const CASES: [unit: string, title: string, key: string, powers: PowerRow[]][] = [
    [
      STATE,
      'Justice of the Supreme Court, District 1',
      'supreme-court-justice-district-1',
      SUPREME_COURT,
    ],
    [
      STATE,
      'Justice of the Supreme Court, District 9',
      'supreme-court-justice-district-9',
      SUPREME_COURT,
    ],
    [
      STATE,
      'Judge of the Court of Criminal Appeals, District 3',
      'court-of-criminal-appeals-judge-district-3',
      CRIMINAL_APPEALS,
    ],
    [
      STATE,
      'District Judge, District 21, Office 1',
      'district-judge-district-21-office-1',
      DISTRICT_COURT,
    ],
    [
      STATE,
      'District Judge, District 1, Office 1',
      'district-judge-district-1-office-1',
      DISTRICT_COURT,
    ],
    [
      OKLAHOMA_COUNTY,
      'District Judge, District 7, Office 5',
      'district-judge-district-7-office-5',
      DISTRICT_COURT,
    ],
    [
      CIMARRON_COUNTY,
      'Cimarron County Associate District Judge',
      'associate-district-judge',
      DISTRICT_COURT,
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      expect(
        powersOf(unit, title)
          .map((r) => [r.power_id, r.relevance, r.quote, r.source_url])
          .sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
    }
    expect(
      powersOf(TULSA_COUNTY, 'Tulsa County Associate District Judge')
        .map((r) => [r.power_id, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'assessment-appeals',
        TITLE(68),
        'Appeals from any other order of the county board of equalization shall be filed in the district court of the same county.',
      ],
      [
        'bail-and-sentencing',
        TITLE(22),
        'Every judicial district may, upon the order of the presiding judge for the district, establish a pretrial bail schedule for felony or misdemeanor offenses',
      ],
      [
        'housing-court',
        TITLE(12),
        'The district court shall have jurisdiction to try all actions for the forcible entry and detention, or detention only, of real property',
      ],
    ]);
    expect(
      powersOf(STATE, 'Justice of the Supreme Court, District 4')
        .map((r) => [r.power_id, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'assessment-appeals',
        TITLE(68),
        'Either the taxpayer or the county assessor may appeal from the district court or Court of Tax Review to the Supreme Court, as provided for in the Code of Civil Procedure',
      ],
      [
        'utility-rates',
        ARTICLE('9'),
        'An appeal from an order of the Corporation Commission affecting the rates, charges, services, practices, rules or regulations of public utilities, or public service corporations, shall be to the Supreme Court only',
      ],
    ]);
    expect(
      powersOf(STATE, 'Judge of the Court of Criminal Appeals, District 5').map((r) => [
        r.power_id,
        r.source_url,
        r.quote,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        TITLE(21),
        'Whenever the death penalty is imposed, and upon the judgment becoming final in the trial court, the sentence shall be reviewed on the record by the Oklahoma Court of Criminal Appeals.',
      ],
    ]);
    // Every entry of a court in the fragment carries the same grants, quoted the same (the merged
    // run keeps only the courts of its saved units).
    const groups: [match: (e: OfficeEntry) => boolean, count: number, first: string][] = [
      [(e) => e.key.startsWith('supreme-court-justice-'), 9, 'supreme-court-justice-district-1'],
      [
        (e) => e.key.startsWith('court-of-criminal-appeals-judge-'),
        5,
        'court-of-criminal-appeals-judge-district-1',
      ],
      // 50 district judges on unions, 12 of one-county districts and the associate district judge.
      [(e) => e.office_type === 'trial-judge', 63, 'associate-district-judge'],
    ];
    for (const [match, count, first] of groups) {
      const entries = familyEntries().filter(match);
      expect(entries, first).toHaveLength(count);
      for (const entry of entries) {
        expect(entry.powers, entry.key).toEqual(
          familyEntries().find((e) => e.key === first)?.powers,
        );
      }
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The trial judges' list holds the type's two defaults, now quoted (housing raised to 3: the
    // district court alone tries forcible entry and detainer, 12 O.S. §§ 1148.1, 1148.7), and one
    // grant the type has no default for.
    expect([...(defaults.get('trial-judge') ?? [])].sort(byPower)).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    // The Court of Civil Appeals carries 20 O.S. § 30.1 (assessment-appeals, relevance 2), for
    // civil appeals assigned by the Supreme Court; the type has no national default.
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    const civilPower = {
      power: 'assessment-appeals',
      relevance: 2,
      citation: '20 O.S. § 30.1',
      source_url: TITLE(20),
      quote:
        'There is hereby established an intermediate appellate court to be known as the Court of Civil Appeals of the State of Oklahoma which shall have the power to determine or otherwise dispose of any cases that are assigned to it by the Supreme Court.',
    };
    const civil = courtEntries().filter((e) => e.key.startsWith('court-of-civil-appeals-judge-'));
    expect(civil).toHaveLength(12);
    for (const entry of civil) {
      expect(entry.powers, entry.key).toEqual([civilPower]);
    }
    for (const title of [
      'Judge of the Court of Civil Appeals, District 1, Office 1',
      'Judge of the Court of Civil Appeals, District 6, Office 2',
    ]) {
      expect(
        powersOf(STATE, title).map((r) => [r.power_id, r.relevance, r.source_url, r.quote]),
        title,
      ).toEqual([
        [civilPower.power, civilPower.relevance, civilPower.source_url, civilPower.quote],
      ]);
    }
  });

  it('trial courts sit on their county unions', () => {
    // Cleveland County (40027) lies in District No. 21 with Garvin and McClain (20 O.S. § 92.22);
    // Tulsa County (40143) in District No. 14 with Pawnee (§ 92.15a).
    const sets = merged.template.template.county_sets;
    expect(sets.find((s) => s.id === 'court-district-21')?.counties).toContain('40027');
    expect(sets.find((s) => s.id === 'court-district-14')?.counties).toContain('40143');
    const view = (title: string) => {
      const o = mergedOffice(STATE, title);
      return [o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key];
    };
    expect(view('District Judge, District 21, Office 3')).toEqual([
      'trial-judge',
      1,
      4,
      false,
      'county_union:OK:court-district-21',
    ]);
    expect(view('District Judge, District 14, Office 1')).toEqual([
      'trial-judge',
      1,
      4,
      false,
      'county_union:OK:court-district-14',
    ]);
    const district = merged.expand.districts.filter(
      (d) => d.source_key === 'county_union:OK:court-district-21',
    );
    expect(district.map((d) => [d.name, d.geometry_quality])).toEqual([
      ['District Court Judicial District No. 21', 'exact'],
    ]);
  });

  it('courts of one county are county offices', () => {
    // District No. 7 is Oklahoma County alone (20 O.S. § 92.8a); every county elects an associate
    // district judge (Const. art. VII, § 8(g)).
    const view = (unit: string, title: string) => {
      const o = mergedOffice(unit, title);
      return [o.office_type_id, o.seats, o.term_years, o.district_key];
    };
    expect(view(OKLAHOMA_COUNTY, 'District Judge, District 7, Office 13')).toEqual([
      'trial-judge',
      1,
      4,
      'tiger:county:40109',
    ]);
    for (const [unit, county, geoid] of COUNTIES) {
      expect(view(unit, `${county} Associate District Judge`), county).toEqual([
        'trial-judge',
        1,
        4,
        `tiger:county:${geoid}`,
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Every court's term begins on the second Monday of January after the election: Const. art.
    // VII, § 2 (the Supreme Court), art. VII-B, § 5 (a retained judge), 20 O.S. § 30.15(B) (the
    // Court of Civil Appeals), art. VII, § 8(f) with the 2024 Terms of Office (the district courts).
    const rule = { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 };
    expect(familyEntries()).toHaveLength(89);
    for (const entry of familyEntries()) {
      expect(entry.term_start?.value, entry.key).toEqual(rule);
    }
    const cited = (key: string) => {
      const start = mergedEntry(key).term_start;
      return [start?.citation, start?.source_url];
    };
    expect(cited('court-of-criminal-appeals-judge-district-2')).toEqual([
      'Okla. Const. art. VII-B, § 5',
      ARTICLE('7B'),
    ]);
    expect(cited('court-of-civil-appeals-judge-district-3-office-2')).toEqual([
      '20 O.S. § 30.15(B)',
      TITLE(20),
    ]);
    // A justice retained on 3 November 2026 and a district judge elected that day take office on
    // Monday 11 January 2027; a Court of Civil Appeals judge retained on 7 November 2028, on Monday
    // 8 January 2029.
    for (const key of ['supreme-court-justice-district-1', 'district-judge-district-21-office-1']) {
      const start = mergedEntry(key).term_start?.value;
      expect(start === undefined ? null : termStartDate(start, 2026), key).toBe('2027-01-11');
    }
    const civil = mergedEntry('court-of-civil-appeals-judge-district-1-office-1').term_start?.value;
    expect(civil === undefined ? null : termStartDate(civil, 2028)).toBe('2029-01-08');
  });

  it('appellate judges stand only for retention, in anchored years', () => {
    // Const. art. VII-B, § 2: the voters of the state answer whether each judge is retained; the
    // 2024 Terms of Office anchor each seat's year.
    const appellate = officesOf(merged, STATE).filter(
      (o) => o.office_type_id === 'state-appellate-judge',
    );
    expect(appellate).toHaveLength(26);
    for (const office of appellate) {
      for (const election of electionsOf(merged, office.slug)) {
        expect([election.kind, election.party], office.title).toEqual(['retention', null]);
      }
    }
    const dates = (title: string) =>
      electionsOf(merged, mergedOffice(STATE, title).slug).map((e) => [e.election_date, e.kind]);
    expect(dates('Justice of the Supreme Court, District 1')).toEqual([
      ['2026-11-03', 'retention'],
      ['2032-11-02', 'retention'],
    ]);
    expect(dates('Justice of the Supreme Court, District 2')).toEqual([
      ['2028-11-07', 'retention'],
    ]);
    expect(dates('Justice of the Supreme Court, District 3')).toEqual([
      ['2030-11-05', 'retention'],
    ]);
    for (const entry of familyEntries()) {
      if (entry.office_type === 'trial-judge') {
        expect(entry.retention, entry.key).toBeNull();
      }
    }
  });
});
