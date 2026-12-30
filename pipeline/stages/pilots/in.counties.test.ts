// Indiana's counties fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Harrison County (18061), Dearborn County (18029), Ohio County (18115) and the consolidated
// city of Indianapolis, which holds Marion County's officers (the listing has no Marion County
// unit), with the counties part composed alone on the federal holiday list. Every expected value is
// written by hand from the fragment, the cited sections and the capture's listing rows; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  IN_COUNTY_CYCLE,
  IN_COUNTY_GENERAL,
  IN_COUNTY_PARTISAN,
  inCountiesPart,
} from '@citizenrun/rules/states/in/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'counties');
/** The municipal family's city type, which Marion County's officers' extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;

const HARRISON_COUNTY = 'census:190098'; // population 39,978
const DEARBORN_COUNTY = 'census:163424'; // population 51,435
const OHIO_COUNTY = 'census:207932'; // population 5,996, the least populous
const INDIANAPOLIS = 'census:207957'; // Indianapolis city (balance), Marion County's consolidated city

const federal = (year: number) => ({ state: 'IN', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Indiana part exports yet. A test-only part declares those ids, and only those,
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
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'municipality')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !inCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !inCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'IN', holidays: federal, parts: [inCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'in-counties-'));
  const templatePath = join(tmp, 'in.yaml');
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
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The officers Ind. Const. art. 6, sec. 2 elects in each county, with the county assessor. */
function rowOffices(prefix: string): Row[] {
  return [
    [`${prefix} Assessor`, 'county-assessor', 1, false],
    [`${prefix} Auditor`, 'county-clerk', 1, false],
    [`${prefix} Clerk of the Circuit Court`, 'county-row-other', 1, false],
    [`${prefix} Coroner`, 'county-row-other', 1, false],
    [`${prefix} Recorder`, 'county-row-other', 1, false],
    [`${prefix} Sheriff`, 'sheriff', 1, false],
    [`${prefix} Surveyor`, 'county-row-other', 1, false],
    [`${prefix} Treasurer`, 'county-treasurer', 1, false],
  ];
}

/** A county whose commissioner size no source read gives: the commissioner placeholder plus the statutory 7-member council (3 at large, 4 districts). */
function placeholderBodies(county: string): Row[] {
  return [
    [`${county} Board of Commissioners`, 'county-executive', 1, true],
    [`${county} Council, At Large`, 'county-commission', 3, false],
    [`${county} Council, District 1`, 'county-commission', 1, false],
    [`${county} Council, District 2`, 'county-commission', 1, false],
    [`${county} Council, District 3`, 'county-commission', 1, false],
    [`${county} Council, District 4`, 'county-commission', 1, false],
  ];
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

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the sheriffs' and county assessors' 2026 elections: the May 5 primary (IC 3-10-1-3) and the
// November 3 general (IC 3-10-2-1); their next, in 2030, lies beyond it.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-05-05', 'primary', 'democratic'],
  ['2026-05-05', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

describe('Indiana counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'IN' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'IN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual([
      'harrison-board-of-commissioners',
      'board-of-commissioners',
      'harrison-county-council-at-large',
      'harrison-county-council',
      'county-council-at-large',
      'county-council',
      'lake-county-council',
      'st-joseph-county-council',
      'auditor',
      'recorder',
      'treasurer',
      'sheriff',
      'coroner',
      'surveyor',
      'clerk-of-the-circuit-court',
      'assessor',
      'prosecuting-attorney',
      'dearborn-ohio-prosecuting-attorney',
    ]);
    const marion = whole.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices);
    const all = [...offices, ...marion];
    expect([...new Set(all.map((o) => o.schedule))].sort()).toEqual([
      IN_COUNTY_CYCLE,
      IN_COUNTY_GENERAL,
    ]);
    expect([...new Set(all.map((o) => o.track_set))]).toEqual([IN_COUNTY_PARTISAN]);
    expect(
      all
        .filter((o) => o.schedule === IN_COUNTY_GENERAL && o.stagger.length > 0)
        .map((o) => [o.key, o.stagger]),
    ).toEqual(
      ['sheriff', 'assessor', 'marion-sheriff', 'marion-assessor'].map((key) => [
        key,
        [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      ]),
    );
    expect(whole.template.county_pay).toBe('local');
    expect(inCountiesPart.countyPay).toBeUndefined();
    expect(
      all
        .filter((o) => o.office_type !== 'district-attorney')
        .every((o) => o.pay !== null && 'local' in o.pay && o.pay.local),
    ).toBe(true);
    const prosecutors = new Map(
      all.filter((o) => o.office_type === 'district-attorney').map((o) => [o.key, o]),
    );
    expect([...prosecutors.keys()].sort()).toEqual([
      'dearborn-ohio-prosecuting-attorney',
      'marion-prosecuting-attorney',
      'prosecuting-attorney',
    ]);
    for (const key of ['prosecuting-attorney', 'dearborn-ohio-prosecuting-attorney']) {
      expect(prosecutors.get(key)?.pay, key).toBeNull();
      expect(prosecutors.get(key)?.pay_range, key).toEqual({
        min_cents: 11010800,
        max_cents: 18351300,
        source_url:
          'https://www.in.gov/dA/d6aeeba643/CJ-letter-to-SBA-MAR-2024-03.05.24-FINAL.pdf?language_id=1',
        quote:
          'Prosecutor - Full-time ,168 ,513 Prosecutor - Part-time @ .66 ,591 ,119 Prosecutor - Part-time @ .6 ,901 ,108',
        citation:
          'Chief Justice of Indiana letter to State Budget Agency (March 5, 2024), IC 33-39-6-5, prosecuting attorney salary range (60% part-time to full-time)',
      });
    }
    expect(prosecutors.get('marion-prosecuting-attorney')?.pay).toEqual({
      kind: 'salary',
      amount_cents: 18351300,
      period: 'year',
      source_url:
        'https://www.in.gov/dA/d6aeeba643/CJ-letter-to-SBA-MAR-2024-03.05.24-FINAL.pdf?language_id=1',
      quote: 'Prosecutor - Full-time ,168 ,513',
      citation:
        'Chief Justice of Indiana letter to State Budget Agency (March 5, 2024), IC 33-39-6-5, full-time prosecuting attorney annual salary',
    });
    expect(prosecutors.get('marion-prosecuting-attorney')?.pay_range).toBeNull();
  });

  it('the placeholder entries carry no count', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const entries = whole.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.placeholder === true);
    expect(entries.map((o) => [o.key, o.office_type])).toEqual([
      ['board-of-commissioners', 'county-executive'],
    ]);
    for (const entry of entries) {
      expect(entry.applies_to).toBeNull();
      expect(entry.seats).toEqual({
        arrangement: 'at_large',
        count: null,
        district_count: null,
        label_pattern: null,
      });
      expect(entry.body_size).toBeNull();
      expect(entry.stagger).toEqual([]);
      expect(entry.term_years).toBeNull();
      expect(entry.schedule).toBe(IN_COUNTY_GENERAL);
      expect(entry.elected_in_part?.value).toBe(true);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Harrison County: its own pages give a three-member board of commissioners and a seven-member
    // council, three at large and four from districts.
    expect(unitOffices(HARRISON_COUNTY)).toEqual(
      (
        [
          ['Harrison County Board of Commissioners', 'county-executive', 3, false],
          ['Harrison County Council, At Large', 'county-commission', 3, false],
          ['Harrison County Council, District 1', 'county-commission', 1, false],
          ['Harrison County Council, District 2', 'county-commission', 1, false],
          ['Harrison County Council, District 3', 'county-commission', 1, false],
          ['Harrison County Council, District 4', 'county-commission', 1, false],
          ['Harrison County Prosecuting Attorney', 'district-attorney', 1, false],
          ...rowOffices('Harrison County'),
        ] as Row[]
      ).sort(byTitle),
    );
    // Dearborn County: the placeholder bodies, its officers, and the prosecuting attorney of the
    // circuit it shares with Ohio County.
    expect(unitOffices(DEARBORN_COUNTY)).toEqual(
      (
        [
          ...placeholderBodies('Dearborn County'),
          ['Prosecuting Attorney, Dearborn and Ohio Counties', 'district-attorney', 1, false],
          ...rowOffices('Dearborn County'),
        ] as Row[]
      ).sort(byTitle),
    );
    // Ohio County: no prosecuting attorney of its own.
    expect(unitOffices(OHIO_COUNTY)).toEqual(
      ([...placeholderBodies('Ohio County'), ...rowOffices('Ohio County')] as Row[]).sort(byTitle),
    );
  });

  it('county council has district and at-large seats', () => {
    const atLarge = officeByTitle(HARRISON_COUNTY, 'Harrison County Council, At Large');
    expect([atLarge.seats, atLarge.body_size, atLarge.term_years]).toEqual([3, 7, 4]);
    expect(atLarge.district_key).toBe('tiger:county:18061');
    for (const n of [1, 2, 3, 4]) {
      const district = officeByTitle(
        HARRISON_COUNTY,
        `Harrison County Council, District ${String(n)}`,
      );
      expect(district.district_key).toBe(
        `parent_fallback:${HARRISON_COUNTY}:district-${String(n)}`,
      );
      expect([district.seats, district.body_size, district.partisan]).toEqual([1, 7, true]);
    }
  });

  it('Marion County and Indianapolis take the consolidated offices', () => {
    // The listing holds Marion County only as its consolidated city: Marion County's officers are
    // the extension entries of the city type, and the board of commissioners and county council
    // are not elected there (the Mayor of Indianapolis is the county executive and the City-County
    // Council the fiscal body, both the municipal family's).
    expect(unitOffices(INDIANAPOLIS)).toEqual(
      (
        [
          ['Marion County Prosecuting Attorney', 'district-attorney', 1, false],
          ...rowOffices('Marion County'),
        ] as Row[]
      ).sort(byTitle),
    );
    expect(
      officesOf(run, INDIANAPOLIS).every((o) => o.district_key === 'tiger:place:1836003'),
    ).toBe(true);
    expect(electionDates(INDIANAPOLIS, 'Marion County Sheriff')).toEqual(ELECTED_2026);
  });

  it('the prosecuting attorney of Dearborn and Ohio counties sits on their union', () => {
    const office = officeByTitle(
      DEARBORN_COUNTY,
      'Prosecuting Attorney, Dearborn and Ohio Counties',
    );
    expect(office.district_key).toBe('county_union:IN:in-prosecutor-dearborn-ohio');
    expect(
      officesOf(run, OHIO_COUNTY).filter((o) => o.office_type_id === 'district-attorney'),
    ).toEqual([]);
  });

  it('a county with no sourced board sizes gets the placeholder entries', () => {
    for (const [key, county] of [
      [DEARBORN_COUNTY, 'Dearborn County'],
      [OHIO_COUNTY, 'Ohio County'],
    ] as const) {
      const office = officeByTitle(key, `${county} Board of Commissioners`);
      expect(office).toMatchObject({
        placeholder: true,
        seats: 1,
        body_size: null,
        term_years: null,
        pay_annual_cents: null,
        where_to_file: null,
      });
      expect(run.expand.officePowers.filter((p) => p.office_key === office.slug)).toEqual([]);
      // Commissioners are elected in part at every even-year general election.
      expect(electionsOf(run, office.slug).length).toBeGreaterThan(0);
    }
    // Harrison takes its own entries, not the placeholders.
    expect(officesOf(run, HARRISON_COUNTY).filter((o) => o.placeholder)).toEqual([]);
  });

  it('sheriffs, assessors, and mapped county officers receive their verified even-year elections', () => {
    for (const [key, county] of [
      [HARRISON_COUNTY, 'Harrison County'],
      [OHIO_COUNTY, 'Ohio County'],
      [INDIANAPOLIS, 'Marion County'],
    ] as const) {
      expect(electionDates(key, `${county} Sheriff`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${county} Assessor`)).toEqual(ELECTED_2026);
      for (const name of ['Auditor', 'Recorder', 'Treasurer', 'Coroner', 'Surveyor']) {
        const dates = electionDates(key, `${county} ${name}`);
        expect(dates.length, `${county} ${name}`).toBeGreaterThan(0);
      }
    }
  });

  it('the declaration window closes at noon on the eighty-eighth day', () => {
    const sheriff = officeByTitle(HARRISON_COUNTY, 'Harrison County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-01-07', '2026-02-06', '12:00']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-07-15', '12:00'],
      // Noon July 3, 2026 is the observed Independence Day: the next business day (IC 3-5-4-1.5).
      ['write_in', '2026-07-06', '12:00'],
    ]);
  });

  it('elections follow the schedules', () => {
    for (const key of [HARRISON_COUNTY, DEARBORN_COUNTY, OHIO_COUNTY, INDIANAPOLIS]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2024-12-11', office.title).toBe(true);
          expect(election.election_date <= '2029-01-14', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });
});

// The statute pass (D-942). The Indiana Code's own pages answer this client with a script shell,
// so each power is cited to the state agency's or the Election Division's publication that states
// it and names the section, and the templates run grounds it there.
const SBOA_SHERIFF = 'https://www.in.gov/sboa/political-subdivisions/counties/sheriff';
const SBOA_AUDITOR = 'https://www.in.gov/sboa/political-subdivisions/counties/auditors';
const SBOA_SURVEYOR = 'https://www.in.gov/sboa/political-subdivisions/counties/drainage-funds';
const SBOA_TREASURER = 'https://www.in.gov/sboa/political-subdivisions/counties/treasurer/';
const SBOA_RECORDER = 'https://www.in.gov/sboa/political-subdivisions/counties/recorder/';
const CTB_CORONER = 'https://www.in.gov/ctb/guidebook';
const SBOA_PROSECUTOR_AUDIT = 'https://www.in.gov/sboa/WebReports/B38184.pdf';
const DLGF_ASSESSOR =
  'https://www.in.gov/dlgf/files/2024-presentations/240124-Wood-Presentation-Assessor-Responsibilities.pdf';
const SBOA_PAYROLL =
  'https://www.in.gov/sboa/files/Byrns_Payroll_2025-Spring-Auditors_Part-1-Virtual.pdf';
const SBOA_APPROPRIATIONS = 'https://www.in.gov/sboa/files/Rogers_Appropriations_2018.pdf';
const ELECTION_MANUAL =
  'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf';

/** [power id, relevance, source_url, citation] */
type PowerRow = [string, number, string, string];

const COUNCIL: PowerRow[] = [
  ['public-employee-bargaining', 3, SBOA_PAYROLL, 'IC 36-2-5-3'],
  ['police-jail-budget', 2, SBOA_APPROPRIATIONS, 'IC 36-2-5-2(b)'],
];
const SHERIFF: PowerRow[] = [['jail-and-patrol', 3, SBOA_SHERIFF, 'IC 36-2-13-5']];
const AUDITOR: PowerRow[] = [
  [
    'property-assessment',
    1,
    SBOA_AUDITOR,
    'Indiana State Board of Accounts, County Auditors (IC 36-2-9)',
  ],
  [
    'public-fund-investment',
    1,
    SBOA_AUDITOR,
    'Indiana State Board of Accounts, County Auditors (IC 36-2-9)',
  ],
];
const SURVEYOR: PowerRow[] = [
  [
    'soil-water-conservation',
    2,
    SBOA_SURVEYOR,
    'Indiana State Board of Accounts, Public Drainage Funds (IC 36-9-27)',
  ],
];
const TREASURER: PowerRow[] = [['public-fund-investment', 2, SBOA_TREASURER, 'IC 5-13-4-16']];
const PROSECUTOR: PowerRow[] = [['charging-decisions', 3, SBOA_PROSECUTOR_AUDIT, 'IC 33-39-1-5']];
const ASSESSOR: PowerRow[] = [['property-assessment', 3, DLGF_ASSESSOR, 'IC 36-2-15-5(a)']];
const CIRCUIT_CLERK: PowerRow[] = [
  ['election-administration', 2, ELECTION_MANUAL, 'IC 3-6-5'],
  ['poll-worker-appointments', 1, ELECTION_MANUAL, 'IC 3-6-5-5'],
];
const RECORDER: PowerRow[] = [
  [
    'zoning-land-use',
    1,
    SBOA_RECORDER,
    'Indiana State Board of Accounts, County Recorder (IC 36-2-11)',
  ],
];
const CORONER: PowerRow[] = [
  [
    'public-health-programs',
    1,
    CTB_CORONER,
    'Indiana State Coroners Training Board, Guidebook for Indiana Coroners (IC 36-2-14)',
  ],
];

/** The family's entries of the merged template (the county type and its extension), by key. */
function familyEntries(template: StateTemplate): Map<string, OfficeEntry> {
  const extension = new Set(['county', 'municipality']);
  return new Map(
    template.government_types
      .filter((type) => extension.has(type.key))
      .flatMap((type) => type.offices)
      .map((entry): [string, OfficeEntry] => [entry.key, entry]),
  );
}

/** The office's power rows, by power id (the expansion's own order). */
function powersOf(slug: string) {
  return run.expand.officePowers
    .filter((p) => p.office_key === slug)
    .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
}

function byPowerId<T extends readonly unknown[]>(rows: readonly T[] | undefined): T[] {
  return [...(rows ?? [])].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

describe('Indiana statute pass, county', () => {
  let merged: StateTemplate;

  beforeAll(async () => {
    merged = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(join(repoRoot(), 'data', 'templates', 'in'))),
    );
  });

  it('statute powers carry their quotes', () => {
    const expected: Record<string, PowerRow[]> = {
      'harrison-board-of-commissioners': [
        ['public-fund-investment', 2, SBOA_TREASURER, 'IC 5-13-7-1'],
      ],
      'harrison-county-council-at-large': COUNCIL,
      'harrison-county-council': COUNCIL,
      auditor: AUDITOR,
      treasurer: TREASURER,
      sheriff: SHERIFF,
      surveyor: SURVEYOR,
      recorder: RECORDER,
      coroner: CORONER,
      'clerk-of-the-circuit-court': CIRCUIT_CLERK,
      assessor: ASSESSOR,
      'prosecuting-attorney': PROSECUTOR,
      'dearborn-ohio-prosecuting-attorney': PROSECUTOR,
      'marion-auditor': AUDITOR,
      'marion-treasurer': TREASURER,
      'marion-sheriff': SHERIFF,
      'marion-surveyor': SURVEYOR,
      'marion-recorder': RECORDER,
      'marion-coroner': CORONER,
      'marion-clerk-of-the-circuit-court': CIRCUIT_CLERK,
      'marion-assessor': ASSESSOR,
      'marion-prosecuting-attorney': PROSECUTOR,
    };
    const entries = familyEntries(merged);
    for (const [key, rows] of Object.entries(expected)) {
      const entry = entries.get(key);
      expect(entry, key).toBeDefined();
      expect(
        entry?.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(rows);
      for (const power of entry?.powers ?? []) {
        expect(power.quote.trim().length, `${key} ${power.power}`).toBeGreaterThan(40);
      }
    }
    // The placeholder bodies carry their statewide fiscal and board-of-finance powers on the
    // template entry.
    expect(entries.get('board-of-commissioners')?.powers.map((p) => p.power)).toEqual([
      'police-jail-budget',
      'public-fund-investment',
    ]);
    expect(entries.get('county-council')?.powers.map((p) => p.power)).toEqual([
      'public-employee-bargaining',
      'police-jail-budget',
    ]);

    // The expansion writes each entry's powers with the template's quote and source.
    const cases: [string, string, string][] = [
      [HARRISON_COUNTY, 'Harrison County Auditor', 'auditor'],
      [HARRISON_COUNTY, 'Harrison County Sheriff', 'sheriff'],
      [HARRISON_COUNTY, 'Harrison County Surveyor', 'surveyor'],
      [HARRISON_COUNTY, 'Harrison County Treasurer', 'treasurer'],
      [HARRISON_COUNTY, 'Harrison County Assessor', 'assessor'],
      [HARRISON_COUNTY, 'Harrison County Clerk of the Circuit Court', 'clerk-of-the-circuit-court'],
      [HARRISON_COUNTY, 'Harrison County Prosecuting Attorney', 'prosecuting-attorney'],
      [
        HARRISON_COUNTY,
        'Harrison County Board of Commissioners',
        'harrison-board-of-commissioners',
      ],
      [HARRISON_COUNTY, 'Harrison County Council, At Large', 'harrison-county-council-at-large'],
      [HARRISON_COUNTY, 'Harrison County Council, District 3', 'harrison-county-council'],
      [
        DEARBORN_COUNTY,
        'Prosecuting Attorney, Dearborn and Ohio Counties',
        'dearborn-ohio-prosecuting-attorney',
      ],
      [INDIANAPOLIS, 'Marion County Auditor', 'marion-auditor'],
      [INDIANAPOLIS, 'Marion County Sheriff', 'marion-sheriff'],
      [INDIANAPOLIS, 'Marion County Surveyor', 'marion-surveyor'],
      [INDIANAPOLIS, 'Marion County Assessor', 'marion-assessor'],
    ];
    for (const [unit, title, key] of cases) {
      const rows = powersOf(officeByTitle(unit, title).slug);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
        title,
      ).toEqual(
        byPowerId(
          entries.get(key)?.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]),
        ),
      );
    }
    expect(
      powersOf(officeByTitle(HARRISON_COUNTY, 'Harrison County Sheriff').slug).map((p) => p.quote),
    ).toEqual([
      "The Sheriff's Department provides peace and court security, jail operations, criminal investigations, apprehension of persons charged with criminal activity, and serves warrants and other court documents.",
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The auditor carries SBOA-sourced property tax duplicate and fiscal officer duties under
    // IC 36-2-9, replacing the county-clerk type's unquoted national election defaults.
    for (const [unit, title] of [
      [HARRISON_COUNTY, 'Harrison County Auditor'],
      [INDIANAPOLIS, 'Marion County Auditor'],
    ] as const) {
      expect(
        powersOf(officeByTitle(unit, title).slug).map((p) => [
          p.power_id,
          p.relevance,
          p.quote,
          p.source_url,
          p.confidence,
        ]),
        title,
      ).toEqual([
        [
          'property-assessment',
          1,
          'The county auditor is part of the property tax process, which includes being responsible for the preparation, preservation, alteration, and maintenance of the tax duplicate.',
          SBOA_AUDITOR,
          'low',
        ],
        [
          'public-fund-investment',
          1,
          'It is through statute that the county auditor is considered the fiscal officer for many of the duties in the county and works closely with all other departments and county offices.',
          SBOA_AUDITOR,
          'low',
        ],
      ]);
    }
    // The council's type has nine defaults; the pass writes two, and the seven it could not quote
    // are not carried.
    expect(
      powersOf(officeByTitle(HARRISON_COUNTY, 'Harrison County Council, District 1').slug).map(
        (p) => p.power_id,
      ),
    ).toEqual(['police-jail-budget', 'public-employee-bargaining']);
    // The recorder's type has no national defaults; its entry carries SBOA-sourced recording
    // duties under IC 36-2-11.
    expect(
      powersOf(officeByTitle(HARRISON_COUNTY, 'Harrison County Recorder').slug).map((p) => [
        p.power_id,
        p.relevance,
        p.quote,
        p.source_url,
        p.confidence,
      ]),
    ).toEqual([
      [
        'zoning-land-use',
        1,
        'The primary duty of the county recorder is to record instruments submitted for recording after ensuring that each instrument presented meets essential requirements. Each instrument must be entered into the Entry Book and properly indexed for future retrieval.',
        SBOA_RECORDER,
        'low',
      ],
    ]);
  });

  // `terms start as the law says` is not written: no county office's term start was read on a
  // page this client could read (the Indiana Code's pages answer with a script shell).
});
