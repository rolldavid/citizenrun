// Alabama's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Barbour County (01005) and Bullock County (01011), the third judicial circuit,
// Mobile County (01097, with its own license commissioner) and Tuscaloosa County (01125, with a tax
// assessor and a tax collector), with the counties part composed alone on the federal holiday
// list. Every expected value is written by hand from the fragment, the cited calendars and the
// capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import {
  AL_COUNTY_CIRCUIT,
  AL_COUNTY_PARTISAN,
  AL_COUNTY_PRESIDENTIAL_QUADRENNIAL,
  alCountiesPart,
} from '@citizenrun/rules/states/al/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al', 'counties');

const BARBOUR = 'census:189541'; // population 24,358
const BULLOCK = 'census:122484'; // population 9,901
const MOBILE = 'census:160533'; // population 412,339
const TUSCALOOSA = 'census:160542'; // population 241,212
const STATE = 'state:AL';
const COUNTIES = [BARBOUR, BULLOCK, MOBILE, TUSCALOOSA] as const;

const federal = (year: number) => ({ state: 'AL', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Alabama part exports yet. A test-only part declares those ids, and only those, with
 * no contests, so the merged template validates while every id of this fragment must be one the
 * counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !alCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !alCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AL', holidays: federal, parts: [alCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'al-counties-'));
  const templatePath = join(tmp, 'al.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
}, 60_000);

function countyEntries(): readonly OfficeEntry[] {
  return template.government_types.filter((t) => t.kind === 'county').flatMap((t) => t.offices);
}

function entry(key: string): OfficeEntry {
  const found = [...countyEntries(), ...template.statewide].find((o) => o.key === key);
  if (found === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return found;
}

type Row = [string, string, number, boolean];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The offices every county gets: the unsized statutory commission, sheriff, circuit clerk and coroner. */
function everyCounty(county: string): Row[] {
  return [
    [`${county} Circuit Clerk`, 'county-row-other', 1, false],
    [`${county} Commission`, 'county-commission', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
  ];
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

type ElectionRow = [string, string, string | null];

function electionDates(key: string, title: string): ElectionRow[] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function elected(primary: string, runoff: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [runoff, 'primary_runoff', 'democratic'],
    [runoff, 'primary_runoff', 'republican'],
    [general, 'general', null],
  ];
}

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the election years 2026 and 2028: the 2026 calendar's May 19 primary, June 16 runoff and
// November 3 general; in 2028 the first Tuesday in March (17-13-3(b)), the fourth Tuesday after it
// and November 7, as the Secretary of State's election cycle calendar lists them.
const ELECTED_2026 = elected('2026-05-19', '2026-06-16', '2026-11-03');
const ELECTED_2028 = elected('2028-03-07', '2028-04-04', '2028-11-07');

describe('Alabama counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'AL' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'AL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    expect(countyEntries().map((o) => o.key)).toEqual([
      'county-commission',
      'sheriff',
      'circuit-clerk',
      'coroner',
      'revenue-commissioner',
      'tax-assessor',
      'tax-collector',
      'license-commissioner',
      'mobile-license-commissioner',
      'barbour-constables',
      'choctaw-constables',
      'conecuh-constables',
      'coosa-constables',
      'dallas-constables',
      'dekalb-constables',
      'franklin-constables',
      'greene-constables',
      'jefferson-constables',
      'marion-constables',
      'mobile-constables',
      'monroe-constables',
      'russell-constables',
      'walker-constables',
      'wilcox-constables',
      'winston-constables',
    ]);
    const offices = [...countyEntries(), ...template.statewide];
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([
      AL_COUNTY_PARTISAN,
      AL_COUNTY_PRESIDENTIAL_QUADRENNIAL,
    ]);
    expect([...new Set(countyEntries().map((o) => o.track_set))]).toEqual([AL_COUNTY_PARTISAN]);
    expect([...new Set(template.statewide.map((o) => o.track_set))]).toEqual([AL_COUNTY_CIRCUIT]);
    expect(template.county_pay).toBe('local');
    expect(alCountiesPart.countyPay).toBeUndefined();
    // Every office is nominated at the party primary (17-13-5(a)).
    for (const office of offices) {
      expect(office.partisan?.value, office.key).toBe(true);
      expect(office.partisan?.citation, office.key).toContain('§ 17-13-5(a)');
    }
  });

  it('the unsized commission entry carries no count', () => {
    const entries = countyEntries().filter((o) => o.seat_count_known === false);
    expect(entries.map((o) => o.key)).toEqual(['county-commission']);
    const [commission] = entries;
    expect(commission?.office_type).toBe('county-commission');
    expect(commission?.applies_to).toBeNull();
    expect(commission?.title).toBe('{jurisdiction} Commission');
    expect(commission?.seats).toEqual({
      arrangement: 'at_large',
      count: null,
      district_count: null,
      label_pattern: null,
    });
    expect([
      commission?.body_size,
      commission?.term_years?.value,
      commission?.pay,
      commission?.district,
    ]).toEqual([null, 4, { local: true }, null]);
    expect(commission?.stagger).toEqual([]);
    expect(commission?.schedule).toBe(AL_COUNTY_PARTISAN);
  });

  it('expands every county to its offices', () => {
    const barbourConstables: Row[] = [
      'Precinct 1',
      'Precinct 2',
      'Precinct 3',
      'Precinct 4',
      'Precinct 5',
      'Precinct 6',
      'Precinct 7',
      'Precinct 8',
      'Precinct 8A',
      'Precinct 9',
      'Precinct 10',
      'Precinct 10A',
      'Precinct 11',
    ].map((label): Row => [`Barbour County Constable, ${label}`, 'county-row-other', 1, false]);
    const mobileConstables: Row[] = Array.from({ length: 80 }, (_, i): Row => [
      `Mobile County Constable, Precinct ${String(i + 1)}`,
      'county-row-other',
      1,
      false,
    ]);

    // Barbour elects constables across 13 precincts; Bullock abolished constables (Ala. Code § 36-23-1(b)).
    expect(unitOffices(BARBOUR), 'Barbour County').toEqual(
      [
        ...everyCounty('Barbour County'),
        ['Barbour County Revenue Commissioner', 'county-assessor', 1, false] as Row,
        ...barbourConstables,
      ].sort(byTitle),
    );
    expect(unitOffices(BULLOCK), 'Bullock County').toEqual(
      [
        ...everyCounty('Bullock County'),
        ['Bullock County Revenue Commissioner', 'county-assessor', 1, false] as Row,
      ].sort(byTitle),
    );
    // Mobile: a revenue commissioner, its own four-year license commissioner, and 80 precinct constables.
    expect(unitOffices(MOBILE)).toEqual(
      [
        ...everyCounty('Mobile County'),
        ['Mobile County License Commissioner', 'county-row-other', 1, false] as Row,
        ['Mobile County Revenue Commissioner', 'county-assessor', 1, false] as Row,
        ...mobileConstables,
      ].sort(byTitle),
    );
    // Tuscaloosa: abolished constables; tax assessor, tax collector and license commissioner.
    expect(unitOffices(TUSCALOOSA)).toEqual(
      [
        ...everyCounty('Tuscaloosa County'),
        ['Tuscaloosa County License Commissioner', 'county-row-other', 1, false] as Row,
        ['Tuscaloosa County Tax Assessor', 'county-assessor', 1, false] as Row,
        ['Tuscaloosa County Tax Collector', 'county-treasurer', 1, false] as Row,
      ].sort(byTitle),
    );
    expect(electionDates(BARBOUR, 'Barbour County Constable, Precinct 1')).toEqual(ELECTED_2028);
    expect(electionDates(MOBILE, 'Mobile County Constable, Precinct 1')).toEqual(ELECTED_2028);
    // Each office is elected countywide on the county's own district.
    const sheriff = officeByTitle(BARBOUR, 'Barbour County Sheriff');
    expect([sheriff.district_key, sheriff.term_years, sheriff.partisan]).toEqual([
      'tiger:county:01005',
      4,
      true,
    ]);
    // Only Mobile gets the Mobile entry, and the general license commissioner skips Mobile.
    expect(entry('mobile-license-commissioner').applies_to?.name_pattern).toBe('^Mobile County$');
    expect(
      officesOf(run, MOBILE).filter((o) => o.title === 'Mobile County License Commissioner'),
    ).toHaveLength(1);
  });

  it('a county without a sourced commission size gets the unsized statutory commission', () => {
    for (const [key, name] of [
      [BARBOUR, 'Barbour County'],
      [MOBILE, 'Mobile County'],
    ] as const) {
      const commission = officeByTitle(key, `${name} Commission`);
      expect(commission).toMatchObject({
        placeholder: false,
        seat_count_known: false,
        seats: 1,
        body_size: null,
        pay_annual_cents: null,
      });
      expect(
        run.expand.officePowers.filter((p) => p.office_key === commission.slug).length,
      ).toBeGreaterThan(0);
      // With no term and no group, each election year of the schedule is the body's.
      expect(electionDates(key, `${name} Commission`)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    }
  });

  it('elections follow the stagger groups', () => {
    for (const [key, name] of [
      [BULLOCK, 'Bullock County'],
      [MOBILE, 'Mobile County'],
    ] as const) {
      // Sheriff and coroner: four-year terms elected in 2026; the revenue commissioner's six-year
      // term in 2026; the circuit clerk's in 2030, outside the window.
      expect(electionDates(key, `${name} Sheriff`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${name} Coroner`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${name} Revenue Commissioner`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${name} Circuit Clerk`)).toEqual([
        ['2030-05-21', 'primary', 'democratic'],
        ['2030-05-21', 'primary', 'republican'],
        ['2030-06-18', 'primary_runoff', 'democratic'],
        ['2030-06-18', 'primary_runoff', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    expect(electionDates(TUSCALOOSA, 'Tuscaloosa County Tax Assessor')).toEqual(ELECTED_2026);
    expect(electionDates(TUSCALOOSA, 'Tuscaloosa County Tax Collector')).toEqual(ELECTED_2026);
    expect(electionDates(TUSCALOOSA, 'Tuscaloosa County License Commissioner')).toEqual([
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-06-18', 'primary_runoff', 'democratic'],
      ['2030-06-18', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // Mobile's license commissioner: a four-year term with no year read, so no election.
    expect(electionDates(MOBILE, 'Mobile County License Commissioner')).toEqual([]);
  });

  it('district attorneys sit on their circuit’s county union', () => {
    // Forty sets: every circuit but the tenth (Jefferson County's two divisions), each set a list
    // of whole counties as the archives' list names them, no county in two. Perry County (01105)
    // is in no circuit that list names, so it is in no set.
    expect(template.county_sets).toHaveLength(40);
    expect(template.county_sets.some((set) => set.id === 'da-circuit-10')).toBe(false);
    const all = template.county_sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(65);
    expect(new Set(all).size).toBe(65);
    expect(all.includes('01073')).toBe(false);
    expect(all.includes('01105')).toBe(false);
    expect(template.county_sets.find((s) => s.id === 'da-circuit-3')?.counties).toEqual([
      '01005',
      '01011',
    ]);
    const attorneys = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'district-attorney')
      .map((o) => [o.title, o.district_key])
      .sort();
    expect(attorneys).toEqual([
      ['District Attorney, 13th Judicial Circuit', 'county_union:AL:da-circuit-13'],
      ['District Attorney, 3rd Judicial Circuit', 'county_union:AL:da-circuit-3'],
      ['District Attorney, 6th Judicial Circuit', 'county_union:AL:da-circuit-6'],
    ]);
    for (const key of COUNTIES) {
      expect(officesOf(run, key).filter((o) => o.office_type_id === 'district-attorney')).toEqual(
        [],
      );
    }
    // Six-year terms elected in 2028.
    expect(electionDates(STATE, 'District Attorney, 3rd Judicial Circuit')).toEqual(ELECTED_2028);
  });

  it('no office of another family', () => {
    // The judge of probate, circuit and district judges are the courts family's; the county board
    // of education and its superintendent the schools family's.
    const types = new Set([...countyEntries(), ...template.statewide].map((o) => o.office_type));
    for (const type of [
      'trial-judge',
      'school-board',
      'school-superintendent',
      'party-committee',
    ]) {
      expect(types.has(type), type).toBe(false);
    }
  });

  it('the filing dates reach the offices', () => {
    const sheriff = officeByTitle(MOBILE, 'Mobile County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2026-01-23', '17:00', 'The county party chairman']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['independent', '2026-05-19', '17:00', 'The judge of probate of the county']]);
    const runoff = electionsOf(run, sheriff.slug).find((e) => e.kind === 'primary_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
    // A district attorney files with the state party chairman, 116 days before Tuesday March 7,
    // 2028: Friday November 12, 2027; an independent with the Secretary of State by the primary.
    const attorney = officeByTitle(STATE, 'District Attorney, 13th Judicial Circuit');
    const daPrimary = electionsOf(run, attorney.slug).find((e) => e.kind === 'primary');
    expect(
      tracksOf(run, daPrimary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2027-11-12', 'The state party chairman']]);
    const daGeneral = electionsOf(run, attorney.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, daGeneral?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.where_to_file,
      ]),
    ).toEqual([['independent', '2028-03-07', 'The Secretary of State']]);
  });

  it('elections follow the schedules', () => {
    for (const key of [...COUNTIES, STATE]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2024-12-11', office.title).toBe(true);
          expect(election.election_date <= '2032-11-02', office.title).toBe(true);
          expect(['primary', 'primary_runoff', 'general']).toContain(election.kind);
        }
      }
    }
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });
});

const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'al');
const CODE = 'https://alison.legislature.state.al.us/code-of-alabama?section=';

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Alabama statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: alRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = [
      ...merged.template.template.government_types
        .filter((t) => t.kind === 'county')
        .flatMap((t) => t.offices),
      ...merged.template.template.statewide,
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return found;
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

  // The county commission's powers: the general and special county taxes (11-3-11(a)(2)), the
  // county roads (11-3-10), the jail it must build and keep (11-14-10), health appropriations at the
  // State Board of Health's request (11-3-11(a)(16)), abatements it shares with municipalities and
  // industrial authorities (40-9B-5(a)), subdivision plats (11-24-2(a)) and voting places
  // (17-6-4(a)).
  const COMMISSION: PowerRow[] = [
    ['property-tax-levy', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['tax-abatements', 2],
    ['zoning-land-use', 2],
    ['election-administration', 2],
  ];
  const ASSESSOR: PowerRow[] = [['property-assessment', 3]];

  const CASES: [unit: string, title: string, key: string, powers: PowerRow[]][] = [
    [BARBOUR, 'Barbour County Sheriff', 'sheriff', [['jail-and-patrol', 3]]],
    [BARBOUR, 'Barbour County Circuit Clerk', 'circuit-clerk', [['election-administration', 2]]],
    [BARBOUR, 'Barbour County Revenue Commissioner', 'revenue-commissioner', ASSESSOR],
    [TUSCALOOSA, 'Tuscaloosa County Tax Assessor', 'tax-assessor', ASSESSOR],
    [
      STATE,
      'District Attorney, 3rd Judicial Circuit',
      'district-attorney-circuit-3',
      [['charging-decisions', 3]],
    ],
  ];

  it('statute powers carry their quotes', () => {
    expect(mergedEntry('county-commission').powers.map((p) => [p.power, p.relevance])).toEqual(
      COMMISSION,
    );
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
      }
    }
    // Every power of this family cites a Code of Alabama section page on the Legislature's host.
    for (const key of ['county-commission', ...CASES.map(([, , key]) => key)]) {
      for (const power of mergedEntry(key).powers) {
        expect(power.source_url.startsWith(CODE), `${key} ${power.power}`).toBe(true);
      }
    }
    expect(powersOf(BARBOUR, 'Barbour County Sheriff').map((r) => [r.quote, r.source_url])).toEqual(
      [
        [
          'The sheriff has the legal custody and charge of the jail in his or her county and all prisoners committed thereto, except in cases otherwise provided by law.',
          `${CODE}14-6-1`,
        ],
      ],
    );
    // Every circuit's district attorney in the fragment (the merged run keeps only the circuits of
    // its saved units) carries the same duty, quoted the same.
    const attorneys = template.statewide.filter((o) => o.office_type === 'district-attorney');
    expect(attorneys).toHaveLength(40);
    for (const attorney of attorneys) {
      expect(attorney.powers, attorney.key).toEqual(
        mergedEntry('district-attorney-circuit-3').powers,
      );
    }
    // The revenue commissioner and the tax assessor take the same assessing grant.
    expect(mergedEntry('revenue-commissioner').powers).toEqual(mergedEntry('tax-assessor').powers);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The commission's list replaces its type's defaults. Not carried: building codes (no section
    // read grants a county one; 11-3A-2(a) lists the only welfare powers), local wage standards
    // (25-7-41(b) forbids them) and public pay bargaining (no section read grants it). Zoning,
    // abatements and public health are written at 2: plat approval but no zoning (11-3A-2(f)),
    // abatements shared with municipalities, health money when the State Board of Health asks.
    const commissionDefaults = [...(defaults.get('county-commission')?.keys() ?? [])];
    const written = mergedEntry('county-commission').powers.map((p) => p.power);
    for (const dropped of [
      'building-energy-codes',
      'local-wage-labor-standards',
      'public-employee-bargaining',
    ]) {
      expect(commissionDefaults, dropped).toContain(dropped);
      expect(written, dropped).not.toContain(dropped);
    }
    // The commission entry has `seat_count_known: false` and carries its statutory powers.
    expect(mergedOffice(BARBOUR, 'Barbour County Commission').placeholder).toBe(false);
    expect(mergedOffice(BARBOUR, 'Barbour County Commission').seat_count_known).toBe(false);
    expect(powersOf(BARBOUR, 'Barbour County Commission').map((r) => r.power_id)).toEqual(
      [...written].sort(),
    );
    // A default the statute grants keeps its id and relevance, now with its quote.
    for (const [type, unit, title] of [
      ['sheriff', BARBOUR, 'Barbour County Sheriff'],
      ['county-assessor', TUSCALOOSA, 'Tuscaloosa County Tax Assessor'],
      ['district-attorney', STATE, 'District Attorney, 3rd Judicial Circuit'],
    ] as const) {
      expect(
        powersOf(unit, title).map((r) => [r.power_id, r.relevance]),
        title,
      ).toEqual([...(defaults.get(type) ?? [])]);
    }
    // The tax collector's entry has no power of the list, so its type's national default stays,
    // with no quote.
    expect(mergedEntry('tax-collector').powers).toEqual([]);
    const collector = powersOf(TUSCALOOSA, 'Tuscaloosa County Tax Collector');
    expect(collector.map((r) => [r.power_id, r.relevance])).toEqual([
      ...(defaults.get('county-treasurer') ?? []),
    ]);
    expect(collector.every((r) => r.quote === null && r.source_url === null)).toBe(true);
    // The coroner and the license commissioners: no national default and no statute power.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(powersOf(BARBOUR, 'Barbour County Coroner')).toEqual([]);
    expect(powersOf(TUSCALOOSA, 'Tuscaloosa County License Commissioner')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 36-3-5 and 36-3-6: the tax assessor's and tax collector's six-year terms run from October 1
    // next after the election.
    const octoberFirst = { month: 10, day: 1, nth_weekday: null, year_offset: 1 };
    for (const [key, section] of [
      ['tax-assessor', '36-3-5'],
      ['tax-collector', '36-3-6'],
    ] as const) {
      const start = mergedEntry(key).term_start;
      expect(start?.value, key).toEqual(octoberFirst);
      expect(start?.source_url, key).toBe(`${CODE}${section}`);
      expect(start?.citation, key).toBe(`Code of Ala. 1975, § ${section}`);
    }
    // Sheriff and coroner (36-3-4(a)) and circuit clerk (36-3-2) start on the first Monday after
    // the second Tuesday in January (on or after January 14).
    const firstMonAfterSecondTue = {
      kind: 'on_or_after',
      month: 1,
      from_day: 14,
      weekday: 'mon',
      year_offset: 1,
    };
    for (const [key, citation] of [
      ['sheriff', 'Ala. Code 36-3-4(a)'],
      ['coroner', 'Ala. Code 36-3-4(a)'],
      ['circuit-clerk', 'Ala. Code 36-3-2'],
    ] as const) {
      const start = mergedEntry(key).term_start;
      expect(start?.value, key).toEqual(firstMonAfterSecondTue);
      expect(start?.citation, key).toBe(citation);
    }
    // Ala. Code 11-3-1(d): county commissioners begin on the second Wednesday after the general election.
    expect(mergedEntry('county-commission').term_start?.value).toEqual({
      kind: 'days_after_election',
      days: null,
      nth_weekday: { n: 2, weekday: 'wed' },
    });
    // Ala. Code 36-3-3: district attorneys begin on the first Monday after the second Tuesday in January.
    expect(mergedEntry('district-attorney-circuit-3').term_start?.value).toEqual(
      firstMonAfterSecondTue,
    );
    expect(mergedEntry('district-attorney-circuit-3').term_start?.citation).toBe(
      'Ala. Code 36-3-3',
    );
    // Locally set revenue and license commissioners stay null here.
    for (const key of [
      'revenue-commissioner',
      'license-commissioner',
      'mobile-license-commissioner',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
