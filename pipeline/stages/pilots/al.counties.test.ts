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
import {
  AL_COUNTY_CIRCUIT,
  AL_COUNTY_PARTISAN,
  alCountiesPart,
} from '@citizenrun/rules/states/al/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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

/** The offices every county gets: the placeholder commission, sheriff, circuit clerk and coroner. */
function everyCounty(county: string): Row[] {
  return [
    [`${county} Circuit Clerk`, 'county-row-other', 1, false],
    [`${county} Commission`, 'county-commission', 1, true],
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
    ]);
    const offices = [...countyEntries(), ...template.statewide];
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([AL_COUNTY_PARTISAN]);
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

  it('the placeholder commission entry carries no count', () => {
    const entries = countyEntries().filter((o) => o.placeholder === true);
    expect(entries.map((o) => o.key)).toEqual(['county-commission']);
    const [placeholder] = entries;
    expect(placeholder?.office_type).toBe('county-commission');
    expect(placeholder?.applies_to).toBeNull();
    expect(placeholder?.title).toBe('{jurisdiction} Commission');
    expect(placeholder?.seats).toEqual({
      arrangement: 'at_large',
      count: null,
      district_count: null,
      label_pattern: null,
    });
    expect([
      placeholder?.body_size,
      placeholder?.term_years,
      placeholder?.pay,
      placeholder?.district,
    ]).toEqual([null, null, null, null]);
    expect(placeholder?.stagger).toEqual([]);
    expect(placeholder?.schedule).toBe(AL_COUNTY_PARTISAN);
  });

  it('expands every county to its offices', () => {
    // Barbour and Bullock: revenue commissioners (the Department of Revenue's county list).
    for (const [key, name] of [
      [BARBOUR, 'Barbour County'],
      [BULLOCK, 'Bullock County'],
    ] as const) {
      expect(unitOffices(key), name).toEqual(
        [
          ...everyCounty(name),
          [`${name} Revenue Commissioner`, 'county-assessor', 1, false] as Row,
        ].sort(byTitle),
      );
    }
    // Mobile: a revenue commissioner and its own four-year license commissioner.
    expect(unitOffices(MOBILE)).toEqual(
      [
        ...everyCounty('Mobile County'),
        ['Mobile County License Commissioner', 'county-row-other', 1, false] as Row,
        ['Mobile County Revenue Commissioner', 'county-assessor', 1, false] as Row,
      ].sort(byTitle),
    );
    // Tuscaloosa: a tax assessor, a tax collector and a license commissioner, no revenue
    // commissioner.
    expect(unitOffices(TUSCALOOSA)).toEqual(
      [
        ...everyCounty('Tuscaloosa County'),
        ['Tuscaloosa County License Commissioner', 'county-row-other', 1, false] as Row,
        ['Tuscaloosa County Tax Assessor', 'county-assessor', 1, false] as Row,
        ['Tuscaloosa County Tax Collector', 'county-treasurer', 1, false] as Row,
      ].sort(byTitle),
    );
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

  it('a county without a sourced commission size gets the placeholder commission', () => {
    for (const [key, name] of [
      [BARBOUR, 'Barbour County'],
      [MOBILE, 'Mobile County'],
    ] as const) {
      const commission = officeByTitle(key, `${name} Commission`);
      expect(commission).toMatchObject({
        placeholder: true,
        seats: 1,
        body_size: null,
        pay_annual_cents: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
      });
      expect(run.expand.officePowers.filter((p) => p.office_key === commission.slug)).toEqual([]);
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
      expect(electionDates(key, `${name} Circuit Clerk`)).toEqual([]);
    }
    expect(electionDates(TUSCALOOSA, 'Tuscaloosa County Tax Assessor')).toEqual(ELECTED_2026);
    expect(electionDates(TUSCALOOSA, 'Tuscaloosa County Tax Collector')).toEqual(ELECTED_2026);
    expect(electionDates(TUSCALOOSA, 'Tuscaloosa County License Commissioner')).toEqual([]);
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
          expect(election.election_date <= '2029-01-14', office.title).toBe(true);
          expect(['primary', 'primary_runoff', 'general']).toContain(election.kind);
        }
      }
    }
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });
});
