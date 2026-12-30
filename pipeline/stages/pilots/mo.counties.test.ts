// Missouri's counties fragment, alone (D-950): checked as a fragment and expanded over the captured
// county units of Adair (third class), Boone (first class), Callaway (second class) and Harrison (a
// township county), and of St. Louis County (a charter county), Johnson (fourth class) and Platte
// (first class, in the sixth judicial circuit), with the counties part composed alone on the federal
// holiday list. Every expected value is written by hand from the fragment, the cited sections and
// the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import {
  MO_COUNTY_APRIL_EVEN,
  MO_COUNTY_APRIL_ODD,
  MO_COUNTY_MIDTERM,
  MO_COUNTY_NONPARTISAN,
  MO_COUNTY_PARTISAN,
  MO_COUNTY_PRESIDENTIAL,
  moCountiesPart,
} from '@citizenrun/rules/states/mo/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'counties.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'counties');

const ADAIR = 'census:168723'; // third class
const BOONE = 'census:129424'; // first class, no charter
const CALLAWAY = 'census:107552'; // second class
const HARRISON = 'census:168737'; // a collector-treasurer county
const ST_LOUIS_COUNTY = 'census:168767'; // charter
const JOHNSON = 'census:129434'; // fourth class
const PLATTE = 'census:129441'; // first class, sixth judicial circuit

const federal = (year: number) => ({ state: 'MO', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Missouri part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !moCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !moCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MO', holidays: federal, parts: [moCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let generalLaw: PilotRun;
let classes: PilotRun;
/** St. Louis County's captured unit renamed for each other charter county under its own name. */
let jackson: PilotRun;
let jacksonFrom2029: PilotRun;
let clay: PilotRun;
let jefferson: PilotRun;
let stCharles: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'mo-counties-'));
  const templatePath = join(tmp, 'mo.yaml');
  await writeFile(templatePath, whole.text);
  const expand = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(join(FIXTURES, folder)),
      today: TODAY,
      now: NOW,
    });
  generalLaw = await expand('general-law');
  classes = await expand('classes');
  // The charter entries are narrowed by name; the expansion reads only the unit's name, so the
  // captured charter county's unit stands in for each charter county under its own name.
  const units = await loadPilotUnits(join(FIXTURES, 'classes'));
  const expandAs = async (name: string, today = TODAY, now = NOW) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: {
        ...units,
        jurisdictions: units.jurisdictions.map((j) =>
          j.source_key === ST_LOUIS_COUNTY ? { ...j, name } : j,
        ),
      },
      today,
      now,
    });
  jackson = await expandAs('Jackson County');
  jacksonFrom2029 = await expandAs(
    'Jackson County',
    '2029-01-01',
    new Date('2029-01-01T12:00:00.000Z'),
  );
  clay = await expandAs('Clay County');
  jefferson = await expandAs('Jefferson County');
  stCharles = await expandAs('St. Charles County');
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(run: PilotRun, key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function expected(rows: readonly Row[]): Row[] {
  return [...rows].sort(byTitle);
}

/** The offices every county without a charter elects (RSMo 49.020, 51.020, 53.010, 56.010, 57.010, 473.730). */
function common(county: string): Row[] {
  return [
    [`${county} Presiding Commissioner`, 'county-commission', 1, false],
    [`${county} Commissioner, District 1`, 'county-commission', 1, false],
    [`${county} Commissioner, District 2`, 'county-commission', 1, false],
    [`${county} Clerk of the County Commission`, 'county-clerk', 1, false],
    [`${county} Assessor`, 'county-assessor', 1, false],
    [`${county} Prosecuting Attorney`, 'district-attorney', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Public Administrator`, 'county-row-other', 1, false],
  ];
}

function row(county: string, title: string, type: string): Row {
  return [`${county} ${title}`, type, 1, false];
}

function officeByTitle(run: PilotRun, key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(
  run: PilotRun,
  key: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(run, key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14).
// The midterm schedule's offices are elected in 2026 (the 4 August primary of each established
// party, RSMo 115.121.2, and the 3 November general); the presidential schedule's in 2028 (8 August
// and 7 November).
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-08-04', 'primary', 'democratic'],
  ['2026-08-04', 'primary', 'libertarian'],
  ['2026-08-04', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-08-08', 'primary', 'democratic'],
  ['2028-08-08', 'primary', 'libertarian'],
  ['2028-08-08', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

function sorted(dates: [string, string, string | null][]): [string, string, string | null][] {
  return [...dates].sort((a, b) => (a.join() < b.join() ? -1 : a.join() > b.join() ? 1 : 0));
}

describe('Missouri counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MO' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'MO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      MO_COUNTY_APRIL_EVEN,
      MO_COUNTY_APRIL_ODD,
      MO_COUNTY_MIDTERM,
      MO_COUNTY_PRESIDENTIAL,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual([
      MO_COUNTY_NONPARTISAN,
      MO_COUNTY_PARTISAN,
    ]);
    expect(template.county_pay).toBe('mixed');
    expect(moCountiesPart.countyPay).toBeDefined();
    expect(offices.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
    expect(offices.every((o) => o.placeholder === undefined)).toBe(true);
    expect(offices.every((o) => o.wikidata_position === null && o.district === null)).toBe(true);
  });

  it('a third-class county takes its commission and row offices', () => {
    const c = 'Adair County';
    expect(unitOffices(generalLaw, ADAIR)).toEqual(
      expected([
        ...common(c),
        row(c, 'Collector of Revenue', 'county-treasurer'),
        row(c, 'Treasurer', 'county-treasurer'),
        row(c, 'Circuit Clerk', 'county-row-other'),
        row(c, 'Recorder of Deeds', 'county-row-other'),
        row(c, 'Coroner', 'county-row-other'),
        row(c, 'Surveyor', 'county-row-other'),
      ]),
    );
  });

  it('a first-class county without a charter takes an auditor and no coroner or surveyor', () => {
    for (const [run, key, c, circuitClerk] of [
      [generalLaw, BOONE, 'Boone County', true],
      [classes, PLATTE, 'Platte County', false],
    ] as const) {
      expect(unitOffices(run, key)).toEqual(
        expected([
          ...common(c),
          row(c, 'Collector of Revenue', 'county-treasurer'),
          row(c, 'Treasurer', 'county-treasurer'),
          ...(circuitClerk ? [row(c, 'Circuit Clerk', 'county-row-other')] : []),
          row(c, 'Recorder of Deeds', 'county-row-other'),
          row(c, 'Auditor', 'county-clerk'),
        ]),
      );
    }
  });

  it('a first-class county elects a coroner only where its commission kept the office', () => {
    const entry = template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'coroner-first-class');
    const pattern = new RegExp(entry?.applies_to?.name_pattern ?? '^$');
    expect(
      ['Cape Girardeau', 'Christian', 'Cole', 'Jasper', 'St. Francois', 'Taney'].map((c) =>
        pattern.test(`${c} County`),
      ),
    ).toEqual([true, true, true, true, true, true]);
    expect(['Boone', 'Platte', 'Greene', 'Adair'].map((c) => pattern.test(`${c} County`))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(entry?.schedule).toBe(MO_COUNTY_PRESIDENTIAL);
  });

  it('a second-class county with a medical examiner takes no coroner', () => {
    const c = 'Callaway County';
    expect(unitOffices(generalLaw, CALLAWAY)).toEqual(
      expected([
        ...common(c),
        row(c, 'Collector of Revenue', 'county-treasurer'),
        row(c, 'Treasurer', 'county-treasurer'),
        row(c, 'Circuit Clerk', 'county-row-other'),
        row(c, 'Recorder of Deeds', 'county-row-other'),
        row(c, 'Surveyor', 'county-row-other'),
        row(c, 'Auditor', 'county-clerk'),
      ]),
    );
  });

  it('a fourth-class county takes the treasurer of the third and fourth classes and an auditor', () => {
    const c = 'Johnson County';
    expect(unitOffices(classes, JOHNSON)).toEqual(
      expected([
        ...common(c),
        row(c, 'Collector of Revenue', 'county-treasurer'),
        row(c, 'Treasurer', 'county-treasurer'),
        row(c, 'Circuit Clerk', 'county-row-other'),
        row(c, 'Recorder of Deeds', 'county-row-other'),
        row(c, 'Coroner', 'county-row-other'),
        row(c, 'Surveyor', 'county-row-other'),
        row(c, 'Auditor', 'county-clerk'),
        [`${c} Emergency Services Board`, 'county-row-other', 7, false],
      ]),
    );
    expect(electionDates(classes, JOHNSON, 'Johnson County Treasurer')).toEqual(
      sorted(ELECTED_2028),
    );
    expect(electionDates(classes, JOHNSON, 'Johnson County Emergency Services Board')).toEqual([
      ['2026-04-07', 'general', null],
      ['2028-04-04', 'general', null],
    ]);
  });

  it('opens elected county emergency services boards only for verified counties and excludes appointed counties', async () => {
    const countyOffices = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    const even = countyOffices.find((o) => o.key === 'emergency-services-board-even');
    const odd = countyOffices.find((o) => o.key === 'emergency-services-board-odd');
    expect(even?.applies_to?.unit_keys).toHaveLength(12);
    expect(odd?.applies_to?.unit_keys).toHaveLength(4);
    const allAllowed = new Set([
      ...(even?.applies_to?.unit_keys ?? []),
      ...(odd?.applies_to?.unit_keys ?? []),
    ]);
    // Verified ballot-elected counties added alongside the original 13 must be present.
    for (const electedKey of [
      'census:129435', // Lawrence (even April)
      'census:129426', // Carroll (odd April)
      'census:168760', // Phelps (odd April)
    ]) {
      expect(allAllowed.has(electedKey), electedKey).toBe(true);
    }
    // Statutory appointed counties without countervailing county ballot proof (RSMo 190.335.11/.12:
    // Christian, Greene, St. Francois, Stoddard) must never appear in the elected unit_keys list.
    for (const appointedKey of [
      'census:193623', // Christian
      'census:168735', // Greene
      'census:129443', // St. Francois
      'census:129445', // Stoddard
    ]) {
      expect(allAllowed.has(appointedKey), appointedKey).toBe(false);
    }
    // Non-verified general-law counties get no emergency services board office.
    for (const [run, key] of [
      [generalLaw, ADAIR],
      [generalLaw, BOONE],
      [generalLaw, CALLAWAY],
      [generalLaw, HARRISON],
      [classes, PLATTE],
      [classes, ST_LOUIS_COUNTY],
    ] as const) {
      expect(
        officesOf(run, key).some((o) => o.title.includes('Emergency Services Board')),
        key,
      ).toBe(false);
    }

    // Odd-year April elected county (Cass County) gets the April 6, 2027 election with the
    // RSMo 115.127.5 filing window (2026-12-15 to 2027-01-05 at 17:00), while a statutory
    // appointed county (Christian County) gets no emergency services board office.
    const baseUnits = await loadPilotUnits(join(FIXTURES, 'classes'));
    const templatePath = join(tmp, 'mo.yaml');
    const cassKey = 'census:168729';
    const christianKey = 'census:193623';
    const remapKey = (key: string) =>
      key === JOHNSON ? cassKey : key === PLATTE ? christianKey : key;
    const oddAndAppointed = await runPilotExpansion({
      templatePath,
      rules,
      units: {
        ...baseUnits,
        jurisdictions: baseUnits.jurisdictions.map((j) => {
          if (j.source_key === JOHNSON) return { ...j, source_key: cassKey, name: 'Cass County' };
          if (j.source_key === PLATTE)
            return { ...j, source_key: christianKey, name: 'Christian County' };
          return j;
        }),
        districts: baseUnits.districts.map((d) => ({
          ...d,
          jurisdiction_key: remapKey(d.jurisdiction_key),
        })),
        fallbacks: baseUnits.fallbacks.map((f) => ({
          ...f,
          source_key: remapKey(f.source_key),
        })),
        geometry: baseUnits.geometry.map((g) => ({
          ...g,
          source_key: remapKey(g.source_key),
        })),
        listing: baseUnits.listing.map((row2) => {
          if (row2.pid6 === '129434') {
            return { ...row2, pid6: '168729', unit_name: 'CASS COUNTY' };
          }
          if (row2.pid6 === '129441') {
            return { ...row2, pid6: '193623', unit_name: 'CHRISTIAN COUNTY' };
          }
          return row2;
        }),
      },
      today: TODAY,
      now: NOW,
    });

    expect(
      officesOf(oddAndAppointed, christianKey).some((o) =>
        o.title.includes('Emergency Services Board'),
      ),
    ).toBe(false);
    const cassBoard = officeByTitle(
      oddAndAppointed,
      cassKey,
      'Cass County Emergency Services Board',
    );
    expect([
      cassBoard.seats,
      cassBoard.body_size,
      cassBoard.term_years,
      cassBoard.partisan,
    ]).toEqual([7, 7, 4, false]);
    expect(electionDates(oddAndAppointed, cassKey, 'Cass County Emergency Services Board')).toEqual(
      [
        ['2025-04-08', 'general', null],
        ['2027-04-06', 'general', null],
      ],
    );
    const april2027 = electionsOf(oddAndAppointed, cassBoard.slug).find(
      (e) => e.election_date === '2027-04-06',
    );
    expect(
      tracksOf(oddAndAppointed, april2027?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-12-15', '2027-01-05', '17:00']]);
  });

  it('a collector-treasurer county takes one collector-treasurer and a combined recorder', () => {
    const c = 'Harrison County';
    expect(unitOffices(generalLaw, HARRISON)).toEqual(
      expected([
        ...common(c),
        row(c, 'Collector-Treasurer', 'county-treasurer'),
        row(c, 'Circuit Clerk', 'county-row-other'),
        row(c, 'Coroner', 'county-row-other'),
        row(c, 'Surveyor', 'county-row-other'),
      ]),
    );
    // Elected in 1956 and every four years after (RSMo 54.010.3): 2028 in the window.
    expect(electionDates(generalLaw, HARRISON, 'Harrison County Collector-Treasurer')).toEqual(
      sorted(ELECTED_2028),
    );
  });

  it('St. Louis County takes its ten charter offices and no public administrator', () => {
    const c = 'St. Louis County';
    expect(unitOffices(classes, ST_LOUIS_COUNTY)).toEqual(
      expected([
        row(c, 'County Executive', 'county-executive'),
        ...[1, 2, 3, 4, 5, 6, 7].map((n) =>
          row(c, `Council Member, District ${String(n)}`, 'county-commission'),
        ),
        row(c, 'Prosecuting Attorney', 'district-attorney'),
        row(c, 'Assessor', 'county-assessor'),
      ]),
    );
    expect(
      officesOf(classes, ST_LOUIS_COUNTY).some((o) => o.title.includes('Public Administrator')),
    ).toBe(false);
    expect(electionDates(classes, ST_LOUIS_COUNTY, `${c} County Executive`)).toEqual(
      sorted(ELECTED_2026),
    );
    expect(electionDates(classes, ST_LOUIS_COUNTY, `${c} Council Member, District 1`)).toEqual(
      sorted(ELECTED_2026),
    );
    expect(electionDates(classes, ST_LOUIS_COUNTY, `${c} Council Member, District 2`)).toEqual(
      sorted(ELECTED_2028),
    );
    expect(electionDates(classes, ST_LOUIS_COUNTY, `${c} Assessor`)).toEqual(sorted(ELECTED_2026));
  });

  it('Jackson County takes its thirteen charter offices (with assessor, no public administrator)', () => {
    // The Constitutional Home Rule Charter: the County Executive (art. III, § 1), nine legislators
    // from six districts and three districts at large (art. II, § 2), the Prosecuting Attorney
    // (art. V, § 1) and the Sheriff (art. VII, § 1); the Assessor under Mo. Const. art. VI, § 18(b)
    // (effective Sept. 3, 2026) with no first election date set yet; Public Administrator is appointed.
    const c = 'Jackson County';
    expect(unitOffices(jackson, ST_LOUIS_COUNTY)).toEqual(
      expected([
        row(c, 'County Executive', 'county-executive'),
        ...[1, 2, 3, 4, 5, 6].map((n) =>
          row(c, `Legislator, District ${String(n)}`, 'county-commission'),
        ),
        ...[1, 2, 3].map((n) =>
          row(c, `Legislator, At-Large District ${String(n)}`, 'county-commission'),
        ),
        row(c, 'Prosecuting Attorney', 'district-attorney'),
        row(c, 'Sheriff', 'sheriff'),
      ]),
    );
    expect(
      officesOf(jackson, ST_LOUIS_COUNTY).some((o) => o.title.includes('Public Administrator')),
    ).toBe(false);
    const assessorEntry = template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'jackson-county-assessor');
    expect(assessorEntry?.effective_from?.value).toBe('2029-01-01');
    expect(assessorEntry?.effective_from?.quote).toContain('Amendment 2');
    // Assessor becomes elected on effective_from (2029-01-01), not before.
    expect(unitOffices(jacksonFrom2029, ST_LOUIS_COUNTY)).toContainEqual(
      row(c, 'Assessor', 'county-assessor'),
    );
    const legislator = officeByTitle(jackson, ST_LOUIS_COUNTY, `${c} Legislator, District 4`);
    expect([legislator.body_size, legislator.term_years, legislator.partisan]).toEqual([
      9,
      4,
      true,
    ]);
    expect(legislator.district_key).toBe(`parent_fallback:${ST_LOUIS_COUNTY}:district-4`);
    expect(electionDates(jackson, ST_LOUIS_COUNTY, `${c} County Executive`)).toEqual(
      sorted(ELECTED_2026),
    );
    expect(electionDates(jackson, ST_LOUIS_COUNTY, `${c} Legislator, At-Large District 2`)).toEqual(
      sorted(ELECTED_2026),
    );
    expect(electionDates(jackson, ST_LOUIS_COUNTY, `${c} Sheriff`)).toEqual(sorted(ELECTED_2028));
    expect(officeByTitle(jackson, ST_LOUIS_COUNTY, `${c} Sheriff`).term_limit_terms).toBe(3);
    expect(officesOf(classes, ST_LOUIS_COUNTY).some((o) => o.title.startsWith('Jackson'))).toBe(
      false,
    );
  });

  it('Clay, Jefferson, and St. Charles take their exact charter office lists', () => {
    // Clay County: 11 nonpartisan offices, no clerk/treasurer/collector/recorder/public administrator.
    const cl = 'Clay County';
    expect(unitOffices(clay, ST_LOUIS_COUNTY)).toEqual(
      expected([
        row(cl, 'Presiding Commissioner', 'county-commission'),
        row(cl, 'Commissioner, Eastern District, Seat 1', 'county-commission'),
        row(cl, 'Commissioner, Western District, Seat 1', 'county-commission'),
        row(cl, 'Commissioner, Eastern District, Seat 2', 'county-commission'),
        row(cl, 'Commissioner, Western District, Seat 2', 'county-commission'),
        row(cl, 'Commissioner, Eastern District, At Large', 'county-commission'),
        row(cl, 'Commissioner, Western District, At Large', 'county-commission'),
        row(cl, 'Prosecuting Attorney', 'district-attorney'),
        row(cl, 'Auditor', 'county-clerk'),
        row(cl, 'Sheriff', 'sheriff'),
        row(cl, 'Assessor', 'county-assessor'),
      ]),
    );
    expect(
      officesOf(clay, ST_LOUIS_COUNTY).some((o) => o.title.includes('Public Administrator')),
    ).toBe(false);
    expect(officesOf(clay, ST_LOUIS_COUNTY).every((o) => o.partisan === false)).toBe(true);
    expect(
      officeByTitle(clay, ST_LOUIS_COUNTY, `${cl} Presiding Commissioner`).term_limit_terms,
    ).toBe(2);
    expect(electionDates(clay, ST_LOUIS_COUNTY, `${cl} Presiding Commissioner`)).toEqual([
      ['2026-08-04', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);

    // Jefferson County: 18 offices (17 charter + elected Public Administrator).
    const jf = 'Jefferson County';
    expect(unitOffices(jefferson, ST_LOUIS_COUNTY)).toEqual(
      expected([
        row(jf, 'County Executive', 'county-executive'),
        ...[1, 2, 3, 4, 5, 6, 7].map((n) =>
          row(jf, `Council Member, District ${String(n)}`, 'county-commission'),
        ),
        row(jf, 'County Clerk', 'county-clerk'),
        row(jf, 'Circuit Clerk', 'county-row-other'),
        row(jf, 'Recorder of Deeds', 'county-row-other'),
        row(jf, 'Collector of Revenue', 'county-treasurer'),
        row(jf, 'Auditor', 'county-clerk'),
        row(jf, 'Prosecuting Attorney', 'district-attorney'),
        row(jf, 'Sheriff', 'sheriff'),
        row(jf, 'Assessor', 'county-assessor'),
        row(jf, 'Treasurer', 'county-treasurer'),
        row(jf, 'Public Administrator', 'county-row-other'),
      ]),
    );

    // St. Charles County: 14 offices, no public administrator; Sheriff & Assessor on midterm cycle.
    const sc = 'St. Charles County';
    expect(unitOffices(stCharles, ST_LOUIS_COUNTY)).toEqual(
      expected([
        row(sc, 'County Executive', 'county-executive'),
        ...[1, 2, 3, 4, 5, 6, 7].map((n) =>
          row(sc, `Council Member, District ${String(n)}`, 'county-commission'),
        ),
        row(sc, 'Director of Elections', 'county-clerk'),
        row(sc, 'Recorder of Deeds', 'county-row-other'),
        row(sc, 'Prosecuting Attorney', 'district-attorney'),
        row(sc, 'Collector of Revenue', 'county-treasurer'),
        row(sc, 'Sheriff', 'sheriff'),
        row(sc, 'Assessor', 'county-assessor'),
      ]),
    );
    expect(
      officesOf(stCharles, ST_LOUIS_COUNTY).some((o) => o.title.includes('Public Administrator')),
    ).toBe(false);
    expect(electionDates(stCharles, ST_LOUIS_COUNTY, `${sc} Sheriff`)).toEqual(
      sorted(ELECTED_2026),
    );
    expect(electionDates(stCharles, ST_LOUIS_COUNTY, `${sc} Assessor`)).toEqual(
      sorted(ELECTED_2026),
    );
    expect(electionDates(stCharles, ST_LOUIS_COUNTY, `${sc} Council Member, District 2`)).toEqual(
      sorted(ELECTED_2028),
    );
  });

  it('the district commissioners sit on the two commission districts', () => {
    for (const n of [1, 2]) {
      const office = officeByTitle(
        generalLaw,
        ADAIR,
        `Adair County Commissioner, District ${String(n)}`,
      );
      expect(office.district_key).toBe(`parent_fallback:${ADAIR}:district-${String(n)}`);
      expect([office.seats, office.body_size, office.term_years, office.partisan]).toEqual([
        1,
        3,
        4,
        true,
      ]);
    }
    const presiding = officeByTitle(generalLaw, ADAIR, 'Adair County Presiding Commissioner');
    expect(presiding.district_key).toBe('tiger:county:29001');
    expect([presiding.seats, presiding.body_size, presiding.term_years]).toEqual([1, 3, 4]);
  });

  it('elections follow the schedules', () => {
    const c = 'Adair County';
    for (const title of [
      'Presiding Commissioner',
      'Clerk of the County Commission',
      'Collector of Revenue',
      'Treasurer',
      'Prosecuting Attorney',
      'Circuit Clerk',
      'Recorder of Deeds',
    ]) {
      expect(sorted(electionDates(generalLaw, ADAIR, `${c} ${title}`)), title).toEqual(
        sorted(ELECTED_2026),
      );
    }
    for (const title of [
      'Commissioner, District 1',
      'Commissioner, District 2',
      'Assessor',
      'Sheriff',
      'Public Administrator',
      'Coroner',
      'Surveyor',
    ]) {
      expect(sorted(electionDates(generalLaw, ADAIR, `${c} ${title}`)), title).toEqual(
        sorted(ELECTED_2028),
      );
    }
    expect(sorted(electionDates(generalLaw, BOONE, 'Boone County Treasurer'))).toEqual(
      sorted(ELECTED_2028),
    );
    expect(sorted(electionDates(generalLaw, BOONE, 'Boone County Auditor'))).toEqual(
      sorted(ELECTED_2026),
    );
    for (const run of [generalLaw, classes]) {
      expect(run.expand.checks.filter((check) => !check.passed).map((c2) => c2.name)).toEqual([]);
    }
  });

  it('the primary filing window closes at 5:00 p.m. on the last Tuesday in March', () => {
    const clerk = officeByTitle(generalLaw, ADAIR, 'Adair County Clerk of the County Commission');
    const primary = electionsOf(generalLaw, clerk.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(generalLaw, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-02-24', '2026-03-31', '17:00']]);
    const general = electionsOf(generalLaw, clerk.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(generalLaw, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', '2026-07-27', '17:00'],
      ['write_in', '2026-10-23', '17:00'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged template, data/templates/mo, expanded with the
// registered Missouri module over the same captured counties. Every expected value is written by
// hand from the fragment and the cited sections of the Revised Statutes and the Jackson County
// charter.
describe('Missouri statute pass, county', () => {
  const TEMPLATE_FOLDER = join(repoRoot(), 'data', 'templates', 'mo');
  const RSMO = (section: string) =>
    `https://revisor.mo.gov/main/OneSection.aspx?section=${section}`;
  const CHARTER =
    'https://www.jacksongov.org/files/sharedassets/public/v/1/our-county/2018-charter-updated-2023-single-pages.pdf';
  const JACKSON = (where: string) => `Jackson County Constitutional Home Rule Charter, ${where}`;
  const COMMISSION_POWERS: [string, number, string][] = [
    ['zoning-land-use', 3, RSMO('64.850')],
    ['property-tax-levy', 2, RSMO('137.055')],
    ['police-jail-budget', 2, RSMO('50.610')],
    ['public-health-programs', 2, RSMO('192.300')],
    ['local-transport-funding', 2, RSMO('137.555')],
  ];
  const LEGISLATURE_POWERS: [string, number, string][] = [
    ['zoning-land-use', 3, CHARTER],
    ['building-energy-codes', 2, CHARTER],
    ['public-health-programs', 2, CHARTER],
    ['police-jail-budget', 2, CHARTER],
    ['property-tax-levy', 2, CHARTER],
  ];
  type StartRule = {
    month: number;
    day: number | null;
    nth_weekday: { n: number; weekday: string } | null;
    year_offset: number;
  };
  const JANUARY_1: StartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

  let merged: StateTemplate;
  let lawRun: PilotRun;
  let classesRun: PilotRun;
  let jacksonRun: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE_FOLDER);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MO',
      officeTypeIds,
      powerIds,
      rules: moRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
    }
    merged = result.template;
    const run = async (folder: string, rename?: [string, string]) => {
      const units = await loadPilotUnits(join(FIXTURES, folder));
      return runPilotExpansion({
        templatePath: TEMPLATE_FOLDER,
        rules: moRules,
        units:
          rename === undefined
            ? units
            : {
                ...units,
                jurisdictions: units.jurisdictions.map((j) =>
                  j.source_key === rename[0] ? { ...j, name: rename[1] } : j,
                ),
              },
        today: TODAY,
        now: NOW,
      });
    };
    lawRun = await run('general-law');
    classesRun = await run('classes');
    // The charter entries are narrowed by name: the captured charter county's unit stands in for
    // Jackson County under that name.
    jacksonRun = await run('classes', [ST_LOUIS_COUNTY, 'Jackson County']);
  }, 120_000);

  function entry(key: string) {
    const found = merged.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one county entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  type PowerRow = [string, number, string | null, string | null];

  function byPower(rows: PowerRow[]): PowerRow[] {
    return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  /** The expansion's power rows of one office, ordered by power id. */
  function powersOf(run: PilotRun, key: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, key, title).slug;
    return byPower(
      run.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote]),
    );
  }

  /** The entry's powers in the same shape and order. */
  function entryRows(key: string): PowerRow[] {
    return byPower(
      entry(key).powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote]),
    );
  }

  it('statute powers carry their quotes', () => {
    for (const key of ['presiding-commissioner', 'district-commissioner']) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url]),
        key,
      ).toEqual(COMMISSION_POWERS);
    }
    for (const key of [
      'jackson-county-legislator-district',
      'jackson-county-legislator-at-large',
    ]) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url]),
        key,
      ).toEqual(LEGISLATURE_POWERS);
    }
    expect(entry('presiding-commissioner').powers[0]?.quote).toBe(
      'the county commission of any county of the first class not having a charter form of government, or of any county of the second, third or fourth class may, after approval by vote of the people as provided in section 64.845, regulate and restrict, by order of record, in the unincorporated portions of the county, the height, number of stories, and size of buildings, the percentage of lots that may be occupied, the size of yards, courts and other open spaces, the density of population, the location and use of buildings, structures and land for trade, industry, residence or other purposes.',
    );
    // One office of each core type of the family, with the entry it comes from and its sections.
    const cases: [PilotRun, string, string, string, [string, number, string][]][] = [
      [
        lawRun,
        ADAIR,
        'Adair County Presiding Commissioner',
        'presiding-commissioner',
        COMMISSION_POWERS,
      ],
      [
        classesRun,
        JOHNSON,
        'Johnson County Commissioner, District 2',
        'district-commissioner',
        COMMISSION_POWERS,
      ],
      [
        lawRun,
        BOONE,
        'Boone County Clerk of the County Commission',
        'county-clerk',
        [['election-administration', 3, RSMO('115.015')]],
      ],
      [
        lawRun,
        ADAIR,
        'Adair County Collector of Revenue',
        'collector-1',
        [['public-fund-investment', 2, RSMO('139.031')]],
      ],
      [
        lawRun,
        HARRISON,
        'Harrison County Collector-Treasurer',
        'collector-treasurer',
        [['public-fund-investment', 2, RSMO('139.031')]],
      ],
      [
        lawRun,
        BOONE,
        'Boone County Treasurer',
        'treasurer-first-second-class',
        [['public-fund-investment', 2, RSMO('110.270')]],
      ],
      [
        lawRun,
        ADAIR,
        'Adair County Treasurer',
        'treasurer-third-fourth-class-1',
        [['public-fund-investment', 2, RSMO('110.270')]],
      ],
      [
        lawRun,
        CALLAWAY,
        'Callaway County Assessor',
        'assessor',
        [['property-assessment', 3, RSMO('137.115')]],
      ],
      [
        classesRun,
        PLATTE,
        'Platte County Prosecuting Attorney',
        'prosecuting-attorney',
        [['charging-decisions', 3, RSMO('56.060')]],
      ],
      [lawRun, ADAIR, 'Adair County Sheriff', 'sheriff', [['jail-and-patrol', 3, RSMO('221.020')]]],
      [
        jacksonRun,
        ST_LOUIS_COUNTY,
        'Jackson County Legislator, At-Large District 3',
        'jackson-county-legislator-at-large',
        LEGISLATURE_POWERS,
      ],
      [
        jacksonRun,
        ST_LOUIS_COUNTY,
        'Jackson County County Executive',
        'jackson-county-executive',
        [
          ['zoning-land-use', 2, CHARTER],
          ['police-jail-budget', 2, CHARTER],
        ],
      ],
      [
        jacksonRun,
        ST_LOUIS_COUNTY,
        'Jackson County Prosecuting Attorney',
        'jackson-county-prosecuting-attorney',
        [['charging-decisions', 3, RSMO('56.060')]],
      ],
      [
        jacksonRun,
        ST_LOUIS_COUNTY,
        'Jackson County Sheriff',
        'jackson-county-sheriff',
        [['jail-and-patrol', 3, CHARTER]],
      ],
    ];
    for (const [run, unit, title, key, powers] of cases) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url]),
        key,
      ).toEqual(powers);
      expect(powersOf(run, unit, title), title).toEqual(entryRows(key));
    }
    expect(powersOf(lawRun, ADAIR, 'Adair County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        RSMO('221.020'),
        'the sheriff of each county in this state shall have the custody, rule, keeping and charge of the jail within his county, and of all the prisoners in such jail, and may appoint a jailer under him, for whose conduct he shall be responsible.',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The auditor keeps accounts of all county appropriations and expenditures under RSMo
    // § 55.030, replacing the county-clerk type's unquoted national election defaults.
    expect(entry('auditor').powers.map((p) => [p.power, p.relevance, p.source_url])).toEqual([
      ['public-fund-investment', 2, RSMO('55.030')],
    ]);
    expect(powersOf(lawRun, BOONE, 'Boone County Auditor')).toEqual(entryRows('auditor'));
    // The circuit clerk accounts for all moneys under RSMo § 483.075, and the public administrator
    // takes charge of estates under RSMo § 473.743.
    expect(powersOf(lawRun, ADAIR, 'Adair County Circuit Clerk')).toEqual(
      entryRows('circuit-clerk'),
    );
    expect(
      entry('public-administrator').powers.map((p) => [p.power, p.relevance, p.source_url]),
    ).toEqual([['public-fund-investment', 1, RSMO('473.743')]]);
    expect(powersOf(lawRun, ADAIR, 'Adair County Public Administrator')).toEqual(
      entryRows('public-administrator'),
    );
    // The statute list replaces the defaults: the commission's tax-abatement, local wage,
    // building-code and bargaining defaults are not carried, and every row it gives is quoted.
    const commission = powersOf(lawRun, ADAIR, 'Adair County Commissioner, District 1');
    expect(commission.map(([power]) => power)).toEqual([
      'local-transport-funding',
      'police-jail-budget',
      'property-tax-levy',
      'public-health-programs',
      'zoning-land-use',
    ]);
    expect(commission.every(([, , url, quote]) => url !== null && quote !== null)).toBe(true);
    // The clerk's statewide election-rules default is not carried.
    expect(powersOf(lawRun, ADAIR, 'Adair County Clerk of the County Commission')).toEqual(
      entryRows('county-clerk'),
    );
    expect(entryRows('county-clerk').map(([power]) => power)).toEqual(['election-administration']);
  });

  it('terms start as the law says', () => {
    const cases: [string, StartRule, string][] = [
      ['presiding-commissioner', JANUARY_1, 'RSMo 49.020'],
      ['district-commissioner', JANUARY_1, 'RSMo 49.020'],
      ['county-clerk', JANUARY_1, 'RSMo 51.020'],
      ['treasurer-first-second-class', JANUARY_1, 'RSMo 54.030'],
      ['treasurer-third-fourth-class-1', JANUARY_1, 'RSMo 54.030'],
      ['treasurer-third-fourth-class-2', JANUARY_1, 'RSMo 54.030'],
      ['treasurer-third-fourth-class-3', JANUARY_1, 'RSMo 54.030'],
      ['assessor', { month: 9, day: 1, nth_weekday: null, year_offset: 1 }, 'RSMo 53.010.1'],
      ['prosecuting-attorney', JANUARY_1, 'RSMo 56.020'],
      ['sheriff', JANUARY_1, 'RSMo 57.010.1'],
      ['circuit-clerk', JANUARY_1, 'RSMo 483.015.1'],
      ['recorder-of-deeds', JANUARY_1, 'RSMo 59.020'],
      ['coroner', JANUARY_1, 'RSMo 58.020'],
      ['coroner-first-class', JANUARY_1, 'RSMo 58.020'],
      [
        'auditor',
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        'RSMo 55.050',
      ],
      ['jackson-county-executive', JANUARY_1, JACKSON('art. III, § 1')],
      ['jackson-county-legislator-district', JANUARY_1, JACKSON('art. II, § 6')],
      ['jackson-county-legislator-at-large', JANUARY_1, JACKSON('art. II, § 6')],
      ['jackson-county-prosecuting-attorney', JANUARY_1, JACKSON('art. V, § 1')],
      ['jackson-county-sheriff', JANUARY_1, JACKSON('art. VII, § 1')],
    ];
    for (const [key, value, citation] of cases) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([value, citation]);
    }
    // The assessor elected at the 2028 general takes office on 1 September 2029, the auditor
    // elected in 2026 on Monday 4 January 2027, and the sheriff elected in 2028 on 1 January 2029.
    const at = (key: string, year: number) => {
      const start = entry(key).term_start;
      return start === null ? null : termStartDate(start.value, year);
    };
    expect([at('assessor', 2028), at('auditor', 2026), at('sheriff', 2028)]).toEqual([
      '2029-09-01',
      '2027-01-04',
      '2029-01-01',
    ]);
    // Charter county term starts: Clay first business day of January (2027-01-04) and September
    // (2029-09-04 after Labor Day); Jefferson & St. Charles Collectors March 1 (2027-03-01);
    // St. Louis County first Tuesday in January (2027-01-05 under Prop. O).
    expect([
      at('clay-presiding-commissioner', 2026),
      at('clay-assessor', 2028),
      at('jefferson-collector-of-revenue', 2026),
      at('st-charles-collector-of-revenue', 2026),
      at('st-louis-county-executive', 2026),
      at('jackson-county-assessor', 2026),
    ]).toEqual([
      '2027-01-04',
      '2029-09-04',
      '2027-03-01',
      '2027-03-01',
      '2027-01-05',
      '2027-01-01',
    ]);
    // Collectors begin on the first Monday in March after the election (RSMo 52.015), and public
    // administrators qualify on or before January 1 (RSMo 473.730.2); collector-treasurer and
    // surveyor stay null.
    const firstMonMarch = {
      month: 3,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    for (const key of ['collector-1', 'collector-2', 'collector-3', 'collector-4']) {
      expect(entry(key).term_start?.value, key).toEqual(firstMonMarch);
      expect(entry(key).term_start?.citation, key).toBe('RSMo 52.015');
    }
    expect(entry('public-administrator').term_start?.value).toEqual(JANUARY_1);
    expect(entry('public-administrator').term_start?.citation).toBe('RSMo 473.730.2');
    for (const key of ['collector-treasurer', 'surveyor']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
