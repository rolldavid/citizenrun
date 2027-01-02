// South Carolina's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over
// the captured rows of Allendale County (45005, the least populous), Berkeley County (45015),
// Greenville County (45045, the most populous) and Horry County (45051), with the counties part
// composed alone on the federal holiday list. Every expected value is written by hand from the
// fragment, the cited sections and the capture's listing rows; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import {
  SC_COUNTY_LOCAL,
  SC_COUNTY_PARTISAN,
  scCountiesPart,
} from '@citizenrun/rules/states/sc/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'counties');

const ALLENDALE = 'census:134409'; // population 7,551
const BERKELEY = 'census:174851'; // population 264,276
const GREENVILLE = 'census:134413'; // population 570,745
const HORRY = 'census:134414'; // population 413,391
const STATE = 'state:SC';

const federal = (year: number) => ({ state: 'SC', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no South Carolina part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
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
      (id) => !scCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !scCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'SC', holidays: federal, parts: [scCountiesPart, stubs] });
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
  tmp = await mkdtemp(join(tmpdir(), 'sc-counties-'));
  const templatePath = join(tmp, 'sc.yaml');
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

/** The officers every county elects (S.C. Const. art. V, sec. 24; S.C. Code 4-9-60). */
function rowOffices(county: string): Row[] {
  return [
    [`${county} Auditor`, 'county-clerk', 1, false],
    [`${county} Clerk of Court`, 'county-row-other', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
}

function districts(prefix: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function elected(
  primary: string,
  runoff: string,
  general: string,
): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [runoff, 'primary_runoff', 'democratic'],
    [runoff, 'primary_runoff', 'republican'],
    [general, 'general', null],
  ];
}

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the general election years 2026 and 2028: the second Tuesday in June (7-13-15(B)), the
// runoff two weeks later (7-13-50) and the November general (7-13-10).
const ELECTED_2026 = elected('2026-06-09', '2026-06-23', '2026-11-03');
const ELECTED_2028 = elected('2028-06-13', '2028-06-27', '2028-11-07');

describe('South Carolina counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'SC' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'SC',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = [...countyEntries(), ...template.statewide];
    expect(countyEntries().map((o) => o.key)).toEqual([
      'greenville-county-council',
      'charleston-county-council',
      'richland-county-council',
      'horry-county-council',
      'lexington-county-council',
      'berkeley-county-council',
      'county-commission-placeholder',
      'fairfield-county-council',
      'horry-county-council-chairman',
      'berkeley-county-supervisor',
      'sheriff',
      'clerk-of-court',
      'coroner',
      'treasurer',
      'auditor',
      'charleston-register-of-deeds',
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      SC_COUNTY_LOCAL,
      SC_COUNTY_PARTISAN,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([SC_COUNTY_PARTISAN]);
    expect(template.county_pay).toBe('local');
    expect(scCountiesPart.countyPay).toBeUndefined();
    // The election years no text read gives: Fairfield's nonpartisan council, the auditor's and
    // Charleston's register of deeds'.
    expect(offices.filter((o) => o.schedule === SC_COUNTY_LOCAL).map((o) => o.key)).toEqual([
      'fairfield-county-council',
      'auditor',
      'charleston-register-of-deeds',
    ]);
    // Every office except Fairfield County Council is nominated on the partisan ballot (7-11-10(A)).
    for (const office of offices) {
      if (office.key === 'fairfield-county-council') {
        expect(office.partisan?.value, office.key).toBe(false);
      } else {
        expect(office.partisan?.value, office.key).toBe(true);
        expect(office.partisan?.citation, office.key).toBe('S.C. Code § 7-11-10(A)');
      }
    }
  });

  it('the placeholder council entry carries no count', () => {
    const entries = countyEntries().filter((o) => o.placeholder === true);
    expect(entries.map((o) => o.key)).toEqual([
      'county-commission-placeholder',
      'fairfield-county-council',
    ]);
    const [placeholder] = entries;
    expect(placeholder?.office_type).toBe('county-commission');
    expect(placeholder?.applies_to?.name_pattern).toBe('^(?!Fairfield County$).*$');
    expect(placeholder?.title).toBe('{jurisdiction} Council');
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
    ]).toEqual([null, null, { local: true }, null]);
    expect(placeholder?.stagger).toEqual([]);
    expect(placeholder?.eligibility).toEqual([]);
    expect(placeholder?.schedule).toBe(SC_COUNTY_PARTISAN);
  });

  it("a county's council follows its form", () => {
    // Each narrowed council, its count and its term from the county's own page or act.
    const councils = countyEntries().filter(
      (o) => o.office_type === 'county-commission' && o.placeholder !== true,
    );
    expect(
      councils.map((o) => [
        o.applies_to?.name_pattern,
        o.seats.arrangement,
        o.seats.district_count?.value,
        o.term_years?.value,
      ]),
    ).toEqual([
      ['^Greenville County$', 'by_district', 12, 4],
      ['^Charleston County$', 'by_district', 9, 4],
      ['^Richland County$', 'by_district', 11, 4],
      ['^Horry County$', 'by_district', 11, 4],
      ['^Lexington County$', 'by_district', 9, 4],
      ['^Berkeley County$', 'by_district', 8, 4],
    ]);
    // Charleston's council salary, stated on the county's page.
    expect(entry('charleston-county-council').pay).toMatchObject({
      kind: 'salary',
      amount_cents: 2_073_800,
      period: 'year',
    });
    // Richland's terms begin on January 1 after the election.
    expect(entry('richland-county-council').term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    // Greenville: twelve districts (17–28) and no placeholder council.
    expect(unitOffices(GREENVILLE)).toEqual(
      [
        ...Array.from({ length: 12 }, (_, i): Row => [
          `Greenville County Council, District ${String(i + 17)}`,
          'county-commission',
          1,
          false,
        ]),
        ...rowOffices('Greenville County'),
      ].sort(byTitle),
    );
    expect(officesOf(run, GREENVILLE).filter((o) => o.placeholder)).toEqual([]);
    const district28 = officeByTitle(GREENVILLE, 'Greenville County Council, District 28');
    expect(district28.district_key).toBe(`parent_fallback:${GREENVILLE}:district-28`);
    expect([district28.body_size, district28.term_years, district28.partisan]).toEqual([
      12,
      4,
      true,
    ]);
    // Four-year staggered terms by district carry no stagger group, so which district is up in
    // which year is not known yet: no election is generated.
    expect(electionsOf(run, district28.slug)).toEqual([]);
  });

  it('a county elects its chairman or supervisor at large where its form provides', () => {
    expect(unitOffices(HORRY)).toEqual(
      [
        ...districts('Horry County Council', 11),
        ['Horry County Council Chairman', 'county-executive', 1, false] as Row,
        ...rowOffices('Horry County'),
      ].sort(byTitle),
    );
    expect(unitOffices(BERKELEY)).toEqual(
      [
        ...districts('Berkeley County Council', 8),
        ['Berkeley County Supervisor', 'county-executive', 1, false] as Row,
        ...rowOffices('Berkeley County'),
      ].sort(byTitle),
    );
    // Horry's chairman's term expires at the end of 2026, Berkeley's supervisor is elected from
    // 1982 every four years: both in 2026, not 2028.
    expect(electionDates(HORRY, 'Horry County Council Chairman')).toEqual(ELECTED_2026);
    expect(electionDates(BERKELEY, 'Berkeley County Supervisor')).toEqual(ELECTED_2026);
  });

  it('a county without a read form gets a placeholder council', () => {
    expect(unitOffices(ALLENDALE)).toEqual(
      [
        ['Allendale County Council', 'county-commission', 1, true] as Row,
        ...rowOffices('Allendale County'),
      ].sort(byTitle),
    );
    const council = officeByTitle(ALLENDALE, 'Allendale County Council');
    expect(council).toMatchObject({
      placeholder: true,
      seats: 1,
      body_size: null,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
    });
    expect(run.expand.officePowers.filter((p) => p.office_key === council.slug)).toEqual([]);
    // Members are elected at each general election (4-9-90), so each election year is the body's.
    expect(electionDates(ALLENDALE, 'Allendale County Council')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
  });

  it('a county gets its elected officers', () => {
    for (const [key, name] of [
      [ALLENDALE, 'Allendale County'],
      [GREENVILLE, 'Greenville County'],
    ] as const) {
      // Sheriff, coroner and clerk of court at each presidential general election (23-11-10,
      // 17-5-10, 14-17-10): 2028 in the window.
      for (const office of ['Sheriff', 'Coroner', 'Clerk of Court']) {
        const title = `${name} ${office}`;
        expect(electionDates(key, title), title).toEqual(ELECTED_2028);
      }
      // The treasurer's four-year term (12-45-20) with no year read, and the auditor with no
      // term read: no election is generated for either.
      expect(electionDates(key, `${name} Treasurer`)).toEqual([]);
      expect(electionDates(key, `${name} Auditor`)).toEqual([]);
    }
    const sheriff = officeByTitle(ALLENDALE, 'Allendale County Sheriff');
    expect([sheriff.term_years, sheriff.partisan, sheriff.district_key]).toEqual([
      4,
      true,
      'tiger:county:45005',
    ]);
    const treasurer = officeByTitle(GREENVILLE, 'Greenville County Treasurer');
    expect(treasurer.term_years).toBe(4);
  });

  it("a county's own elected officers stay its own", () => {
    // Charleston's register of deeds is listed among its elected officials; no captured county
    // gets one.
    expect(entry('charleston-register-of-deeds').applies_to?.name_pattern).toBe(
      '^Charleston County$',
    );
    for (const key of [ALLENDALE, BERKELEY, GREENVILLE, HORRY]) {
      expect(officesOf(run, key).filter((o) => o.title.endsWith('Register of Deeds'))).toEqual([]);
    }
  });

  it('solicitors sit on their judicial circuit', () => {
    // Sixteen circuits (14-5-610(A)), each a set of whole counties; every county in exactly one.
    expect(template.county_sets.map((set) => set.id)).toEqual(
      Array.from({ length: 16 }, (_, i) => `solicitor-circuit-${String(i + 1)}`),
    );
    const all = template.county_sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(46);
    expect(new Set(all).size).toBe(46);
    expect(template.county_sets.find((s) => s.id === 'solicitor-circuit-13')?.counties).toEqual([
      '45045',
      '45077',
    ]);
    expect(template.county_sets.find((s) => s.id === 'solicitor-circuit-14')?.counties).toEqual([
      '45005',
      '45049',
      '45029',
      '45053',
      '45013',
    ]);
    // The captured counties' circuits: the 9th (Berkeley), 13th (Greenville), 14th (Allendale) and
    // 15th (Horry), each one office in the state on its union, none in a county.
    const solicitors = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'district-attorney')
      .map((o) => [o.title, o.district_key])
      .sort();
    expect(solicitors).toEqual([
      ['Solicitor, 13th Judicial Circuit', 'county_union:SC:solicitor-circuit-13'],
      ['Solicitor, 14th Judicial Circuit', 'county_union:SC:solicitor-circuit-14'],
      ['Solicitor, 15th Judicial Circuit', 'county_union:SC:solicitor-circuit-15'],
      ['Solicitor, 9th Judicial Circuit', 'county_union:SC:solicitor-circuit-9'],
    ]);
    for (const key of [ALLENDALE, BERKELEY, GREENVILLE, HORRY]) {
      expect(officesOf(run, key).filter((o) => o.office_type_id === 'district-attorney')).toEqual(
        [],
      );
    }
    // The 2022 and 2026 calendars list circuits 3, 5, 6, 12, 13 and 15; the 2024 calendar the rest.
    expect(electionDates(STATE, 'Solicitor, 13th Judicial Circuit')).toEqual(ELECTED_2026);
    expect(electionDates(STATE, 'Solicitor, 15th Judicial Circuit')).toEqual(ELECTED_2026);
    expect(electionDates(STATE, 'Solicitor, 9th Judicial Circuit')).toEqual(ELECTED_2028);
    expect(electionDates(STATE, 'Solicitor, 14th Judicial Circuit')).toEqual(ELECTED_2028);
  });

  it("no judge or commission office from the General Assembly's elections", () => {
    // Circuit judges and the Public Service Commission are elected by the General Assembly; the
    // probate judge is the courts family's.
    const types = new Set([...countyEntries(), ...template.statewide].map((o) => o.office_type));
    for (const type of ['state-appellate-judge', 'trial-judge', 'utility-commission']) {
      expect(types.has(type), type).toBe(false);
    }
  });

  it('the filing period and the petition deadline reach the offices', () => {
    const chairman = officeByTitle(HORRY, 'Horry County Council Chairman');
    const primary = electionsOf(run, chairman.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2026-03-16',
        '2026-03-30',
        '12:00',
        'county board of voter registration and elections',
      ],
    ]);
    const general = electionsOf(run, chairman.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2026-07-15', '12:00']]);
    // A runoff takes no filing.
    const runoff = electionsOf(run, chairman.slug).find((e) => e.kind === 'primary_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
    // 2028, under 2026 Act No. 137: March 25 is a Saturday, so the close moves to Monday, March 27;
    // July 15 is a Saturday, so the petition is due Monday, July 17.
    const sheriff = officeByTitle(GREENVILLE, 'Greenville County Sheriff');
    const sheriffPrimary = electionsOf(run, sheriff.slug).find((e) => e.kind === 'primary');
    expect(tracksOf(run, sheriffPrimary?.source_key ?? '').map((t) => t.closes_on)).toEqual([
      '2028-03-27',
    ]);
    const sheriffGeneral = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, sheriffGeneral?.source_key ?? '').map((t) => t.closes_on)).toEqual([
      '2028-07-17',
    ]);
    // A solicitor files with the State Election Commission.
    const solicitor = officeByTitle(STATE, 'Solicitor, 13th Judicial Circuit');
    const solicitorPrimary = electionsOf(run, solicitor.slug).find((e) => e.kind === 'primary');
    expect(tracksOf(run, solicitorPrimary?.source_key ?? '').map((t) => t.where_to_file)).toEqual([
      'State Election Commission',
    ]);
  });

  it('elections follow the schedules', () => {
    for (const key of [ALLENDALE, BERKELEY, GREENVILLE, HORRY, STATE]) {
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

// The statute pass (D-941, D-942) on the merged template, data/templates/sc, expanded with the
// registered South Carolina module over the same captured counties. Power ids, relevance and pages
// are written by hand from the fragment's entries and the sections they quote.
const CODE = 'https://www.scstatehouse.gov/code/';
type PowerRow = [string, number, string];

/** A county council's statute powers (S.C. Code 4-9-30, 6-29-720, 6-9-10, 12-44-40), in order. */
const COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, `${CODE}t06c029.php`],
  ['building-energy-codes', 2, `${CODE}t06c009.php`],
  ['tax-abatements', 3, `${CODE}t12c044.php`],
  ['police-jail-budget', 2, `${CODE}t04c009.php`],
  ['public-health-programs', 2, `${CODE}t04c009.php`],
  ['local-transport-funding', 2, `${CODE}t04c009.php`],
  ['property-tax-levy', 2, `${CODE}t04c009.php`],
  ['public-employee-bargaining', 2, `${CODE}t04c009.php`],
];

describe('South Carolina statute pass, county', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'sc');
  let mergedTemplate: StateTemplate;
  let merged: PilotRun;

  beforeAll(async () => {
    mergedTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/sc'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: scRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function countyAndStatewide(): readonly OfficeEntry[] {
    return [
      ...mergedTemplate.government_types
        .filter((t) => t.kind === 'county')
        .flatMap((t) => t.offices),
      ...mergedTemplate.statewide,
    ];
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = countyAndStatewide().find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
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

  /** The merged template's county or statewide entry behind one office of the run. */
  function entryOf(unit: string, title: string): OfficeEntry {
    const slug = mergedOffice(unit, title).slug;
    const ref = merged.expand.officeRefs.find((r) => r.slug === slug);
    return mergedEntry(ref?.template_key ?? '');
  }

  function powerRows(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The expansion orders an office's rows by power id, not by the entry's order.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [string, string, readonly PowerRow[]][] = [
      [GREENVILLE, 'Greenville County Council, District 17', COUNCIL_POWERS],
      [BERKELEY, 'Berkeley County Council, District 8', COUNCIL_POWERS],
      [HORRY, 'Horry County Council Chairman', COUNCIL_POWERS],
      [
        BERKELEY,
        'Berkeley County Supervisor',
        [['public-employee-bargaining', 2, `${CODE}t04c009.php`]],
      ],
      [ALLENDALE, 'Allendale County Sheriff', [['jail-and-patrol', 3, `${CODE}t23c013.php`]]],
      [
        ALLENDALE,
        'Allendale County Treasurer',
        [['public-fund-investment', 2, `${CODE}t12c045.php`]],
      ],
      [ALLENDALE, 'Allendale County Auditor', [['property-assessment', 2, `${CODE}t12c039.php`]]],
      [
        STATE,
        'Solicitor, 13th Judicial Circuit',
        [['charging-decisions', 3, `${CODE}t01c007.php`]],
      ],
    ];
    for (const [unit, title, powers] of expected) {
      const entry = entryOf(unit, title);
      expect(
        entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
        title,
      ).toEqual(powers);
      const rows = powerRows(unit, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance, r.source_url ?? '']),
        title,
      ).toEqual([...powers].sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        title,
      ).toEqual(entry.powers.map((p) => [p.power, p.quote, p.source_url]).sort(byPower));
    }
    // Every circuit's solicitor carries the same docket section.
    const solicitors = mergedTemplate.statewide.filter(
      (o) => o.office_type === 'district-attorney',
    );
    expect(solicitors).toHaveLength(16);
    for (const solicitor of solicitors) {
      expect(
        solicitor.powers.map((p) => [p.power, p.relevance, p.citation]),
        solicitor.key,
      ).toEqual([['charging-decisions', 3, 'S.C. Code § 1-7-330']]);
    }
    expect(powerRows(ALLENDALE, 'Allendale County Sheriff')[0]?.quote).toBe(
      'The deputy sheriffs shall patrol the entire county at least twice a week by sections assigned to each by the sheriff, remaining on duty at night when occasion or circumstances suggest the propriety thereof to prevent or detect crime or to make an arrest.',
    );
    expect(
      powerRows(GREENVILLE, 'Greenville County Council, District 17').find(
        (r) => r.power_id === 'zoning-land-use',
      )?.quote,
    ).toBe(
      'the governing body of a municipality or county may adopt a zoning ordinance to help implement the comprehensive plan.',
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // A council's default that no section read grants the council is not carried.
    const council = powerRows(GREENVILLE, 'Greenville County Council, District 17');
    expect(defaults.get('county-commission')?.has('local-wage-labor-standards')).toBe(true);
    expect(council.map((r) => r.power_id)).not.toContain('local-wage-labor-standards');
    expect(council.every((r) => r.quote !== null)).toBe(true);
    // The auditor (county-clerk) runs no election: the county board of voter registration and
    // elections does (7-5-10), so neither election default stays beside the statute row.
    const auditor = powerRows(ALLENDALE, 'Allendale County Auditor').map((r) => r.power_id);
    for (const dropped of ['election-administration', 'election-rules-enforcement']) {
      expect(defaults.get('county-clerk')?.has(dropped), dropped).toBe(true);
      expect(auditor, dropped).not.toContain(dropped);
    }
    // The coroner and clerk of court are county row offices with no national default; each carries
    // its cited statutory powers.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      entryOf(ALLENDALE, 'Allendale County Coroner').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
      ]),
    ).toEqual([
      ['jail-and-patrol', 1, 'S.C. Code § 23-15-120'],
      ['public-health-programs', 1, 'S.C. Code § 17-5-530(A)'],
    ]);
    expect(
      powerRows(ALLENDALE, 'Allendale County Coroner').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([
      ['jail-and-patrol', 1, 'https://www.scstatehouse.gov/code/t23c015.php'],
      ['public-health-programs', 1, 'https://www.scstatehouse.gov/code/t17c005.php'],
    ]);
    expect(entryOf(ALLENDALE, 'Allendale County Clerk of Court').powers).toEqual([
      {
        power: 'public-fund-investment',
        relevance: 1,
        citation: 'S.C. Code § 14-17-730',
        source_url: 'https://www.scstatehouse.gov/code/t14c017.php',
        quote:
          'If any clerk fail to pay over fines and forfeitures received by him or any moneys paid to him by order or permission of the court within five days after demand of the person entitled to receive the same, he shall forfeit and pay five per cent per month until the same shall be paid over,',
      },
      {
        power: 'property-tax-levy',
        relevance: 1,
        citation: 'S.C. Code § 12-24-60',
        source_url: 'https://www.scstatehouse.gov/code/t12c024.php',
        quote:
          'The clerk of court or register of deeds, before recording a deed subject to the fee imposed by this chapter, shall collect the fee and place a notation on the deed containing the following information: the date the deed was filed; the fee collected; and any other information required by the county.',
      },
    ]);
    expect(
      powerRows(ALLENDALE, 'Allendale County Clerk of Court').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([
      ['property-tax-levy', 1, 'https://www.scstatehouse.gov/code/t12c024.php'],
      ['public-fund-investment', 1, 'https://www.scstatehouse.gov/code/t14c017.php'],
    ]);
    // The placeholder council carries its statutory powers on the template entry, while the
    // expanded placeholder office receives no power rows.
    expect(
      mergedEntry('county-commission-placeholder').powers.map((p) => [p.power, p.relevance]),
    ).toEqual([
      ['property-tax-levy', 3],
      ['zoning-land-use', 3],
      ['police-jail-budget', 3],
      ['public-health-programs', 3],
      ['local-transport-funding', 2],
    ]);
    expect(powerRows(ALLENDALE, 'Allendale County Council')).toEqual([]);
  });

  it('terms start as the law says', () => {
    const JANUARY_FIRST = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    // 4-9-610: a council-administrator council's terms begin on the first of January after the
    // election; Charleston's page names that form.
    const charleston = mergedEntry('charleston-county-council').term_start;
    expect(charleston?.value).toEqual(JANUARY_FIRST);
    expect(charleston?.citation).toBe('S.C. Code § 4-9-610');
    expect(charleston?.source_url).toBe(`${CODE}t04c009.php`);
    // Richland's own page.
    expect(mergedEntry('richland-county-council').term_start?.value).toEqual(JANUARY_FIRST);
    // 12-45-20: the treasurer's term begins on the first day of July after the election.
    const treasurer = mergedEntry('treasurer').term_start;
    expect(treasurer?.value).toEqual({ month: 7, day: 1, nth_weekday: null, year_offset: 1 });
    expect(treasurer?.citation).toBe('S.C. Code § 12-45-20');
    // 4-9-90: a council whose form's article fixes no start (Berkeley's council-supervisor form,
    // 4-9-410) begins its terms on the second of January after the election.
    const berkeley = mergedEntry('berkeley-county-council').term_start;
    expect(berkeley?.value).toEqual({ month: 1, day: 2, nth_weekday: null, year_offset: 1 });
    expect(berkeley?.citation).toBe('S.C. Code § 4-9-90');
    expect(berkeley?.source_url).toBe(`${CODE}t04c009.php`);
    // S.C. Code 4-11-10 starts sheriff, clerk of court, and coroner on the first Tuesday in January
    // and county auditors on July 1 next following election. Councils with unread forms and
    // solicitors stay null.
    const firstTueJan = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 1,
    };
    for (const key of ['sheriff', 'clerk-of-court', 'coroner']) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(firstTueJan);
      expect(mergedEntry(key).term_start?.citation, key).toBe('S.C. Code 4-11-10');
    }
    expect(mergedEntry('auditor').term_start?.value).toEqual({
      month: 7,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    expect(mergedEntry('auditor').term_start?.citation).toBe('S.C. Code 4-11-10');
    // S.C. Code 4-9-90: county council seats begin on January 2 following the election.
    const jan2After = { month: 1, day: 2, nth_weekday: null, year_offset: 1 };
    for (const key of [
      'greenville-county-council',
      'horry-county-council',
      'lexington-county-council',
      'horry-county-council-chairman',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(jan2After);
    }
    expect(mergedEntry('berkeley-county-supervisor').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 1,
      weekday: 'tue',
      year_offset: 1,
    });
    expect(mergedEntry('berkeley-county-supervisor').term_start?.citation).toBe(
      'S.C. Code 4-11-10',
    );
    expect(mergedEntry('solicitor-circuit-13').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 9,
      weekday: 'wed',
      year_offset: 1,
    });
    expect(mergedEntry('solicitor-circuit-13').term_start?.citation).toBe('S.C. Code 1-7-310');
    expect(mergedEntry('county-commission-placeholder').term_start?.value).toEqual(jan2After);
    expect(mergedEntry('county-commission-placeholder').term_start?.citation).toBe(
      'S.C. Code § 4-9-90',
    );
  });
});
