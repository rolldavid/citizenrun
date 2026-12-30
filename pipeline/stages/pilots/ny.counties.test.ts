// New York's counties fragment, alone (D-950, D-951): checked as a fragment, with the counties
// part composed alone on the federal holiday list, each of the 57 county names of the listing
// matched against the fragment's entries as PIPE-expand step 2 matches them, and the fragment
// expanded over five saved units (Erie, a charter county with an executive and a legislature;
// Hamilton, a county governed by its board of supervisors; Nassau, whose sheriff is appointed; and
// the New York city unit with New York County). Every expected value is written by hand from the
// fragment, the saved units and the cited sources; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  NY_COUNTY_CONSTITUTIONAL,
  NY_COUNTY_EVEN_YEAR,
  NY_COUNTY_NYC,
  NY_COUNTY_PARTISAN,
  nyCountiesPart,
} from '@citizenrun/rules/states/ny/counties';
import { nyRules } from '@citizenrun/rules/states/ny';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'counties.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny', 'counties');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
/** The saved units. */
const ERIE = 'census:170419';
const HAMILTON = 'census:170421';
const NASSAU = 'census:170425';
const NEW_YORK_CITY = 'census:194805';
/** The offices the counties family gives, so the stubbed sections' offices are left out. */
const FAMILY_TYPES = new Set([
  'county-commission',
  'county-executive',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
  'district-attorney',
  'sheriff',
]);
/** The municipal family's city type, which New York City's county officers extend. */
const STUB_KINDS = { stubKinds: { city: 'city' } } as const;
/**
 * The boroughs whose county the saved units hold: stage 1's output has no geometry row for the
 * other four counties of the city (tiger:county:36005, 36047, 36081, 36085), so the expansion runs
 * on the template without their sets and their offices.
 */
const CAPTURED_BOROUGHS = new Set(['nyc-borough-new-york']);

const federal = (year: number) => ({ state: 'NY', year, holidays: federalHolidays(year) });

/** The 57 county units of the listing (New York City's five counties are not among them). */
const COUNTIES = [
  'Albany',
  'Allegany',
  'Broome',
  'Cattaraugus',
  'Cayuga',
  'Chautauqua',
  'Chemung',
  'Chenango',
  'Clinton',
  'Columbia',
  'Cortland',
  'Delaware',
  'Dutchess',
  'Erie',
  'Essex',
  'Franklin',
  'Fulton',
  'Genesee',
  'Greene',
  'Hamilton',
  'Herkimer',
  'Jefferson',
  'Lewis',
  'Livingston',
  'Madison',
  'Monroe',
  'Montgomery',
  'Nassau',
  'Niagara',
  'Oneida',
  'Onondaga',
  'Ontario',
  'Orange',
  'Orleans',
  'Oswego',
  'Otsego',
  'Putnam',
  'Rensselaer',
  'Rockland',
  'St. Lawrence',
  'Saratoga',
  'Schenectady',
  'Schoharie',
  'Schuyler',
  'Seneca',
  'Steuben',
  'Suffolk',
  'Sullivan',
  'Tioga',
  'Tompkins',
  'Ulster',
  'Warren',
  'Washington',
  'Wayne',
  'Westchester',
  'Wyoming',
  'Yates',
];
/** The Department of State's table: a county executive elected in 18 counties. */
const EXECUTIVE = new Set([
  'Albany',
  'Broome',
  'Chautauqua',
  'Chemung',
  'Dutchess',
  'Erie',
  'Monroe',
  'Montgomery',
  'Nassau',
  'Oneida',
  'Onondaga',
  'Orange',
  'Putnam',
  'Rensselaer',
  'Rockland',
  'Suffolk',
  'Ulster',
  'Westchester',
]);
/** The counties governed by a board of the town supervisors, with no legislature of their own. */
const SUPERVISORS = new Set([
  'Chenango',
  'Columbia',
  'Delaware',
  'Essex',
  'Fulton',
  'Hamilton',
  'Livingston',
  'Madison',
  'Ontario',
  'Saratoga',
  'Schoharie',
  'Seneca',
  'Warren',
  'Washington',
  'Wayne',
  'Wyoming',
]);
/** The counties the Department of State's table lists with no charter, whose treasurer the County Law elects. */
const NO_CHARTER = new Set([
  'Allegany',
  'Cattaraugus',
  'Cayuga',
  'Chenango',
  'Clinton',
  'Columbia',
  'Cortland',
  'Delaware',
  'Essex',
  'Franklin',
  'Fulton',
  'Genesee',
  'Greene',
  'Hamilton',
  'Jefferson',
  'Lewis',
  'Livingston',
  'Madison',
  'Niagara',
  'Ontario',
  'Orleans',
  'Oswego',
  'Otsego',
  'St. Lawrence',
  'Saratoga',
  'Schoharie',
  'Schuyler',
  'Seneca',
  'Steuben',
  'Tioga',
  'Warren',
  'Washington',
  'Wayne',
  'Wyoming',
  'Yates',
]);
/** The counties whose sheriff a charter makes appointive. */
const APPOINTED_SHERIFF = new Set(['Nassau', 'Westchester']);
/** The six charter counties with an elected county comptroller in this fragment. */
const COMPTROLLER = new Set(['Albany', 'Dutchess', 'Oneida', 'Onondaga', 'Suffolk', 'Ulster']);

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no New York part exports yet. A test-only part declares those ids, and only those,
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
      .filter((t) => t.kind !== 'county' && t.key !== 'city')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !nyCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !nyCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'NY', holidays: federal, parts: [nyCountiesPart, stubs] });
}

/** The template without the borough sets the saved units hold no geometry for, nor their offices. */
function withCapturedBoroughs(template: StateTemplate): StateTemplate {
  const copy = structuredClone(template);
  copy.county_sets = copy.county_sets.filter(
    (set) => !set.id.startsWith('nyc-borough-') || CAPTURED_BOROUGHS.has(set.id),
  );
  for (const type of copy.government_types) {
    type.offices = type.offices.filter(
      (o) =>
        o.district === null ||
        !o.district.county_union.startsWith('nyc-borough-') ||
        CAPTURED_BOROUGHS.has(o.district.county_union),
    );
  }
  return copy;
}

let fragmentText: string;
let wholeText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  wholeText = whole.text;
  template = whole.template;
  rules = withStubbedIds(template);
  dir = await mkdtemp(join(tmpdir(), 'ny-counties-'));
  const templatePath = join(dir, 'ny.yaml');
  await writeFile(templatePath, serializeTemplate(withCapturedBoroughs(template)));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The family's offices of one saved unit: title, type, seats, district, placeholder. */
function familyOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no ${title}`);
  }
  return found;
}

function countyType() {
  const types = template.government_types.filter((t) => t.kind === 'county');
  expect(types).toHaveLength(1);
  const [county] = types;
  if (county === undefined) {
    throw new Error('no county type');
  }
  return county;
}

/** The titles PIPE-expand step 2 gives a county unit of this name, by the entries that apply. */
function titlesFor(name: string): string[] {
  const holds = (entry: { applies_to: { name_pattern: string | null } | null }) => {
    const pattern = entry.applies_to?.name_pattern ?? null;
    return pattern === null || patternMatches(pattern, name);
  };
  const ordinary = countyType().offices.filter((e) => e.placeholder !== true && holds(e));
  const types = new Set(ordinary.map((e) => e.office_type));
  const placeholders = countyType().offices.filter(
    (e) => e.placeholder === true && holds(e) && !types.has(e.office_type),
  );
  return [...ordinary, ...placeholders]
    .map((entry) => entry.title.replace('{jurisdiction}', name))
    .sort();
}

/** The years of 2029's June primary (the fourth Tuesday, June 26) and its November election. */
const YEAR_2029 = [
  '2029-06-26 primary conservative',
  '2029-06-26 primary democratic',
  '2029-06-26 primary republican',
  '2029-06-26 primary working_families',
  '2029-11-06 general',
];

describe('New York counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'NY' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(wholeText, {
      state: 'NY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.kind === 'county' || t.key === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => o.schedule.startsWith('ny_county_'));
    expect(offices).toHaveLength(19);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [NY_COUNTY_CONSTITUTIONAL, NY_COUNTY_EVEN_YEAR, NY_COUNTY_NYC].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([NY_COUNTY_PARTISAN]);
    expect([...nyCountiesPart.schedules].sort()).toEqual(
      [NY_COUNTY_CONSTITUTIONAL, NY_COUNTY_EVEN_YEAR, NY_COUNTY_NYC].sort(),
    );
    expect(nyCountiesPart.trackSets).toEqual([NY_COUNTY_PARTISAN]);
    // Each county sets its officers' pay; the part gives no countyPay (D-317). The borough
    // presidents' salary is the Charter's (§ 81(c)).
    expect(template.county_pay).toBe('local');
    const isPresident = (key: string) => key.startsWith('nyc-borough-president-');
    expect(
      offices
        .filter((o) => o.placeholder !== true && !isPresident(o.key))
        .every((o) => o.pay !== null && 'local' in o.pay),
    ).toBe(true);
    const presidentPay = offices
      .filter((o) => isPresident(o.key))
      .map((o) => (o.pay !== null && 'amount_cents' in o.pay ? o.pay.amount_cents : null));
    expect(presidentPay).toEqual([21180000, 21180000, 21180000, 21180000, 21180000]);
    expect(nyCountiesPart.countyPay).toBeUndefined();
  });

  it('a county takes its constitutional offices', () => {
    // N.Y. Const. art. XIII, § 13(a): a sheriff, a county clerk and a district attorney in each
    // county, the sheriff's office appointive by charter in Nassau and Westchester.
    const keys = countyType().offices.map((o) => [o.key, o.office_type, o.schedule]);
    expect(keys).toEqual([
      ['sheriff', 'sheriff', NY_COUNTY_CONSTITUTIONAL],
      ['county-clerk', 'county-clerk', NY_COUNTY_CONSTITUTIONAL],
      ['district-attorney', 'district-attorney', NY_COUNTY_CONSTITUTIONAL],
      ['county-treasurer-1', 'county-treasurer', NY_COUNTY_EVEN_YEAR],
      ['county-treasurer-2', 'county-treasurer', NY_COUNTY_EVEN_YEAR],
      ['county-executive', 'county-executive', NY_COUNTY_EVEN_YEAR],
      ['county-comptroller', 'county-row-other', NY_COUNTY_EVEN_YEAR],
      ['erie-county-legislature', 'county-commission', NY_COUNTY_EVEN_YEAR],
      ['county-legislature', 'county-commission', NY_COUNTY_EVEN_YEAR],
    ]);
    for (const key of ['sheriff', 'county-clerk', 'district-attorney']) {
      const entry = countyType().offices.find((o) => o.key === key);
      expect(entry?.seats.count?.citation, key).toBe('N.Y. Const. art. XIII, § 13(a)');
      expect(entry?.term_years?.value, key).toBe(4);
      expect(entry?.stagger, key).toEqual([]);
    }
  });

  it('each county gets the offices its form of government gives', () => {
    expect(COUNTIES).toHaveLength(57);
    expect(NO_CHARTER.size).toBe(35);
    for (const short of COUNTIES) {
      const name = `${short} County`;
      const expected = [`${name} Clerk`, `${name} District Attorney`];
      if (!APPOINTED_SHERIFF.has(short)) {
        expected.push(`${name} Sheriff`);
      }
      if (NO_CHARTER.has(short)) {
        expected.push(`${name} Treasurer`);
      }
      if (EXECUTIVE.has(short)) {
        expected.push(`${name} Executive`);
      }
      if (COMPTROLLER.has(short)) {
        expected.push(`${name} Comptroller`);
      }
      if (!SUPERVISORS.has(short)) {
        expected.push(short === 'Erie' ? 'Erie County Legislator, {label}' : `${name} Legislature`);
      }
      expect(titlesFor(name), name).toEqual(expected.sort());
    }
    // The family's share of the full-state check: every county unit takes an office.
    expect(COUNTIES.filter((short) => titlesFor(`${short} County`).length === 0)).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    const erie = 'tiger:county:36029';
    expect(familyOffices(ERIE)).toEqual(
      (
        [
          ['Erie County Clerk', 'county-clerk', 1, erie, false],
          ['Erie County District Attorney', 'district-attorney', 1, erie, false],
          ['Erie County Executive', 'county-executive', 1, erie, false],
          ...Array.from({ length: 11 }, (_, i) => [
            `Erie County Legislator, District ${String(i + 1)}`,
            'county-commission',
            1,
            `parent_fallback:${ERIE}:district-${String(i + 1)}`,
            false,
          ]),
          ['Erie County Sheriff', 'sheriff', 1, erie, false],
        ] as [string, string, number, string, boolean][]
      ).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    // Hamilton is governed by its board of supervisors, the town supervisors: no legislature here.
    const hamilton = 'tiger:county:36041';
    expect(familyOffices(HAMILTON)).toEqual([
      ['Hamilton County Clerk', 'county-clerk', 1, hamilton, false],
      ['Hamilton County District Attorney', 'district-attorney', 1, hamilton, false],
      ['Hamilton County Sheriff', 'sheriff', 1, hamilton, false],
      ['Hamilton County Treasurer', 'county-treasurer', 1, hamilton, false],
    ]);
    // Nassau's sheriff is appointed by the county executive (Nassau County Charter § 2001).
    const nassau = 'tiger:county:36059';
    expect(familyOffices(NASSAU)).toEqual([
      ['Nassau County Clerk', 'county-clerk', 1, nassau, false],
      ['Nassau County District Attorney', 'district-attorney', 1, nassau, false],
      ['Nassau County Executive', 'county-executive', 1, nassau, false],
      ['Nassau County Legislature', 'county-commission', 1, nassau, true],
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // Counties whose local law has not yet been modeled take the placeholder entry's office:
    // Nassau gets one placeholder seat, every act-on field null, no election, and no step 3
    // placeholder beside it (its fixed officers apply). Erie expands its 11 statutory districts.
    const legislature = officeTitled(NASSAU, 'Nassau County Legislature');
    expect([legislature.placeholder, legislature.seats, legislature.term_years]).toEqual([
      true,
      1,
      null,
    ]);
    expect([legislature.seats_up_next, legislature.pay_annual_cents]).toEqual([null, null]);
    expect(electionsOf(run, legislature.slug)).toEqual([]);
    expect(
      officesOf(run, NASSAU)
        .filter((o) => o.placeholder)
        .map((o) => o.title),
    ).toEqual(['Nassau County Legislature']);
    expect(officesOf(run, ERIE).filter((o) => o.placeholder)).toEqual([]);
    expect(officesOf(run, HAMILTON).filter((o) => o.placeholder)).toEqual([]);
  });

  it('New York City takes its offices and the boroughs sit on their counties', () => {
    // The borough president and the district attorney of New York County, each on the borough's
    // single-county union; the other four boroughs' offices are written the same way on their own
    // sets (the saved units hold no geometry for those counties).
    const union = 'county_union:NY:nyc-borough-new-york';
    expect(familyOffices(NEW_YORK_CITY)).toEqual([
      ['New York Borough President', 'county-executive', 1, union, false],
      ['New York County District Attorney', 'district-attorney', 1, union, false],
    ]);
    const district = run.expand.districts.find((d) => d.source_key === union);
    expect([district?.name, district?.level, district?.jurisdiction_key]).toEqual([
      'New York County',
      'county',
      'state:NY',
    ]);
    const extension = template.government_types
      .filter((t) => t.key === 'city')
      .flatMap((t) => t.offices);
    expect(extension.map((o) => [o.key, o.district?.county_union, o.stagger[0]?.first])).toEqual([
      ['nyc-borough-president-bronx', 'nyc-borough-bronx', 2025],
      ['nyc-borough-president-kings', 'nyc-borough-kings', 2025],
      ['nyc-borough-president-new-york', 'nyc-borough-new-york', 2025],
      ['nyc-borough-president-queens', 'nyc-borough-queens', 2025],
      ['nyc-borough-president-richmond', 'nyc-borough-richmond', 2025],
      ['nyc-district-attorney-bronx', 'nyc-borough-bronx', 2023],
      ['nyc-district-attorney-kings', 'nyc-borough-kings', 2025],
      ['nyc-district-attorney-new-york', 'nyc-borough-new-york', 2025],
      ['nyc-district-attorney-queens', 'nyc-borough-queens', 2023],
      ['nyc-district-attorney-richmond', 'nyc-borough-richmond', 2023],
    ]);
    // Charter §§ 81(a), 1139 and Public Officers Law § 3; § 1115; § 82(9) (land-use recommendations).
    for (const entry of extension.filter((o) => o.key.startsWith('nyc-borough-president-'))) {
      expect(
        [
          entry.eligibility.map((row) => row.citation),
          entry.job_restrictions.map((row) => row.citation),
          entry.powers.map((row) => [row.power, row.relevance]),
        ],
        entry.key,
      ).toEqual([
        [
          'New York City Charter § 81(a)',
          'New York City Charter § 1139',
          'N.Y. Public Officers Law § 3(1)',
        ],
        ['New York City Charter § 1115'],
        [['zoning-land-use', 1]],
      ]);
    }
    for (const entry of extension.filter((o) => o.key.startsWith('nyc-district-attorney-'))) {
      expect(entry.term_years?.value, entry.key).toBe(4);
      expect(entry.term_years?.citation, entry.key).toBe('N.Y. County Law § 926(1)');
      expect(entry.term_years?.source_url, entry.key).toBe(
        'https://legislation.nysenate.gov/pdf/laws/CNT926',
      );
    }
    for (const entry of extension) {
      const pattern = entry.applies_to?.name_pattern ?? '';
      expect(patternMatches(pattern, 'New York city'), entry.key).toBe(true);
      expect(patternMatches(pattern, 'Buffalo city'), entry.key).toBe(false);
    }
    expect(
      template.county_sets
        .filter((set) => set.id.startsWith('nyc-borough-'))
        .map((set) => [set.id, set.counties]),
    ).toEqual([
      ['nyc-borough-bronx', ['36005']],
      ['nyc-borough-kings', ['36047']],
      ['nyc-borough-new-york', ['36061']],
      ['nyc-borough-queens', ['36081']],
      ['nyc-borough-richmond', ['36085']],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 7 December 2026 (2 November 2025) to 1,095 days after
    // it. New York County's borough president and district attorney were elected in 2025 and are
    // elected every fourth odd year: the 2025 election (4 November; its 24 June primary is before
    // the window), then 2029. The county officers outside the city carry no cited years and no
    // derived cycle in a capture, so they get no election (D-923).
    const odd = ['2025-11-04 general', ...YEAR_2029];
    expect(dates(officeTitled(NEW_YORK_CITY, 'New York Borough President').slug)).toEqual(odd);
    expect(dates(officeTitled(NEW_YORK_CITY, 'New York County District Attorney').slug)).toEqual(
      odd,
    );
    for (const title of [
      'Erie County Clerk',
      'Erie County District Attorney',
      'Erie County Executive',
      'Erie County Sheriff',
    ]) {
      expect(electionsOf(run, officeTitled(ERIE, title).slug), title).toEqual([]);
    }
  });

  it("the 2029 borough president's tracks follow the petition windows", () => {
    // June 26, 2029 less 119, 85 and 82 days: signing from Tuesday February 27, filing Monday April
    // 2 to Thursday April 5; the opportunity-to-ballot petitions due on Thursday April 12; the
    // independent petitions signed from Tuesday April 17 and filed May 22 to May 29.
    const elections = electionsOf(
      run,
      officeTitled(NEW_YORK_CITY, 'New York Borough President').slug,
    );
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
        t.petition_due,
        t.closes_time,
      ]),
    ).toEqual([
      ['party_primary', '2029-02-27', '2029-04-02', '2029-04-05', '2029-04-05', '23:59'],
      ['write_in', '2029-03-20', null, '2029-04-12', '2029-04-12', '17:00'],
    ]);
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2029-11-06');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
      ]),
    ).toEqual([['independent', '2029-04-17', '2029-05-22', '2029-05-29']]);
  });
});

// The statute pass (D-942): the merged template (every family's fragment with state.yaml) expanded
// over the same saved units with the registered module. Power ids, relevance and term starts are
// written by hand from the fragment's entries and the sections they quote.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ny');
const LAWS = 'https://legislation.nysenate.gov/pdf/laws/';

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('New York statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: nyRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(typeKey: string, key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === typeKey)
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no ${typeKey} entry ${key}`);
    }
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found[0] === undefined || found.length !== 1) {
      throw new Error(`no one office ${title}`);
    }
    return found[0];
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The county legislative body (County Law § 150-a(2) reads every "board of supervisors" of the
  // laws as the elected legislature): the county planning board it sets up and appoints (General
  // Municipal Law § 239-c(2)), the business investment exemption it may reduce by local law (Real
  // Property Tax Law § 485-b(7)), the health district and board of health (Public Health Law
  // § 340(1)(a)), the county road map (Highway Law § 115), the county levy (Real Property Tax Law
  // § 900(1)), employees' pay (County Law § 205), the election commissioners (Election Law
  // § 3-204(4)), temporary investments (General Municipal Law § 11(2)(a)) and soil conservation
  // districts (County Law § 223(1)).
  const LEGISLATURE: [string, number][] = [
    ['zoning-land-use', 1],
    ['tax-abatements', 2],
    ['public-health-programs', 2],
    ['local-transport-funding', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 2],
    ['public-fund-investment', 2],
    ['soil-water-conservation', 1],
  ];

  const CASES: [unit: string, title: string, key: string, powers: [string, number][]][] = [
    [ERIE, 'Erie County Sheriff', 'sheriff', [['jail-and-patrol', 3]]],
    [ERIE, 'Erie County District Attorney', 'district-attorney', [['charging-decisions', 3]]],
    [HAMILTON, 'Hamilton County Treasurer', 'county-treasurer-1', [['public-fund-investment', 2]]],
    [NASSAU, 'Nassau County District Attorney', 'district-attorney', [['charging-decisions', 3]]],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = entry('county', key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(mergedOffice(unit, title).slug);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
    }
    const sheriff = powersOf(mergedOffice(ERIE, 'Erie County Sheriff').slug);
    expect(sheriff.map((r) => [r.power_id, r.relevance, r.quote, r.source_url])).toEqual([
      [
        'jail-and-patrol',
        3,
        'Except as provided in subdivision two of this section, the sheriff of each county shall have custody of the county jail of such county.',
        `${LAWS}COR500-C`,
      ],
    ]);
    const da = powersOf(mergedOffice(ERIE, 'Erie County District Attorney').slug);
    expect(da.map((r) => [r.power_id, r.source_url])).toEqual([
      ['charging-decisions', `${LAWS}CNT700`],
    ]);
    // Both treasurer entries carry the same section; Hamilton is on the first.
    expect(entry('county', 'county-treasurer-2').powers).toEqual(
      entry('county', 'county-treasurer-1').powers,
    );
    expect(entry('county', 'county-treasurer-1').powers[0]?.citation).toBe(
      'N.Y. County Law § 550(2)',
    );
    // The legislature is a placeholder entry: it carries the statute's powers, and the placeholder
    // office each unit gets has no power rows (PIPE-expand step 2).
    const legislature = entry('county', 'county-legislature');
    expect(legislature.placeholder).toBe(true);
    expect(legislature.powers.map((p) => [p.power, p.relevance])).toEqual(LEGISLATURE);
    expect(legislature.powers.map((p) => p.source_url)).toEqual(
      [
        'GMU239-C',
        'RPT485-B',
        'PBH340',
        'HAY115',
        'RPT900',
        'CNT205',
        'ELN3-204',
        'GMU11',
        'CNT223',
      ].map((page) => `${LAWS}${page}`),
    );
    expect(legislature.powers[6]?.quote).toBe(
      'Commissioners of election shall be appointed by the county legislative body, or in the city of New York, by the city council.',
    );
    const nassauLegislature = mergedOffice(NASSAU, 'Nassau County Legislature');
    expect(nassauLegislature.placeholder).toBe(true);
    expect(powersOf(nassauLegislature.slug)).toEqual([]);
    const written = [
      ...legislature.powers,
      ...CASES.flatMap(([, , key]) => entry('county', key).powers),
    ];
    for (const power of written) {
      expect(power.source_url.startsWith(LAWS), power.power).toBe(true);
      expect(power.quote.length, power.power).toBeGreaterThan(0);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The legislature's defaults that no section read grants are not carried.
    const commission = defaults.get('county-commission');
    for (const dropped of [
      'local-wage-labor-standards',
      'building-energy-codes',
      'police-jail-budget',
    ]) {
      expect(commission?.has(dropped), dropped).toBe(true);
      expect(
        entry('county', 'county-legislature').powers.map((p) => p.power),
        dropped,
      ).not.toContain(dropped);
    }
    // The county clerk carries N.Y. County Law § 526(1) (appointing a deputy county clerk),
    // replacing the county-clerk national defaults with its quoted statutory row.
    const clerkQuote =
      'Within ten days after assuming the duties of the office, each county clerk shall appoint a deputy county clerk by an instrument in writing filed and recorded in his office.';
    const clerkUrl = 'https://legislation.nysenate.gov/pdf/laws/CNT526/';
    expect(entry('county', 'county-clerk').powers).toEqual([
      {
        power: 'public-employee-bargaining',
        relevance: 1,
        source_url: clerkUrl,
        quote: clerkQuote,
        citation: 'N.Y. County Law § 526(1)',
      },
    ]);
    const clerk = powersOf(mergedOffice(ERIE, 'Erie County Clerk').slug);
    expect(
      clerk.map((r) => [r.power_id, r.relevance, r.source_url, r.quote, r.confidence]),
    ).toEqual([['public-employee-bargaining', 1, clerkUrl, clerkQuote, 'low']]);
    // New York County's district attorney carries the NYC-specific County Law § 927 prosecutorial duty.
    expect(
      entry('city', 'nyc-district-attorney-new-york').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
      ]),
    ).toEqual([['charging-decisions', 3, 'N.Y. County Law § 927']]);
    const nycDa = powersOf(mergedOffice(NEW_YORK_CITY, 'New York County District Attorney').slug);
    expect(nycDa.map((r) => [r.power_id, r.relevance, r.source_url, r.quote !== null])).toEqual([
      ['charging-decisions', 3, 'https://legislation.nysenate.gov/pdf/laws/CNT927', true],
    ]);
    // Elected county executives frame the executive budget across charter counties (N.Y. Department
    // of State, Local Government Handbook (2024), § 5.5.1.2).
    expect(entry('county', 'county-executive').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['property-tax-levy', 2],
      ['police-jail-budget', 2],
      ['public-health-programs', 2],
    ]);
    expect(defaults.get('county-executive')).toBeUndefined();
    expect(
      powersOf(mergedOffice(ERIE, 'Erie County Executive').slug).map((r) => [
        r.power_id,
        r.relevance,
        r.quote !== null,
      ]),
    ).toEqual([
      ['police-jail-budget', 2, true],
      ['property-tax-levy', 2, true],
      ['public-health-programs', 2, true],
    ]);
  });

  it('terms start as the law says', () => {
    // County Law § 400(1): sheriff, county clerk and treasurer from "the first day of January next
    // succeeding his election"; § 400(1-a): a district attorney outside New York City from "the
    // first day of January following the general election".
    const rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const [key, citation] of [
      ['sheriff', 'N.Y. County Law § 400(1)'],
      ['county-clerk', 'N.Y. County Law § 400(1)'],
      ['county-treasurer-1', 'N.Y. County Law § 400(1)'],
      ['county-treasurer-2', 'N.Y. County Law § 400(1)'],
      ['district-attorney', 'N.Y. County Law § 400(1-a)'],
    ] as const) {
      const start = entry('county', key).term_start;
      expect(start?.value, key).toEqual(rule);
      expect(start?.citation, key).toBe(citation);
      expect(start?.source_url, key).toBe(`${LAWS}CNT400`);
    }
    // A sheriff elected in November 2026 takes office on 1 January 2027.
    const sheriffStart = entry('county', 'sheriff').term_start;
    expect(sheriffStart === null ? null : termStartDate(sheriffStart.value, 2026)).toBe(
      '2027-01-01',
    );
    // Public Officers Law § 4 sets 1 January as the default term start for county executives and
    // New York City district attorneys; county legislatures remain null.
    expect(entry('county', 'county-executive').term_start?.value).toEqual(rule);
    expect(entry('county', 'county-executive').term_start?.citation).toBe(
      'N.Y. Public Officers Law § 4',
    );
    const comptroller = entry('county', 'county-comptroller');
    expect(comptroller.term_years).toBeNull();
    expect(comptroller.term_start?.value).toEqual(rule);
    expect(comptroller.term_start?.citation).toBe('N.Y. Public Officers Law § 4');
    expect(comptroller.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['public-fund-investment', 2, 'N.Y. County Law § 577(1)(g)'],
    ]);
    expect(entry('county', 'county-legislature').term_start).toBeNull();
    expect(entry('city', 'nyc-district-attorney-new-york').term_start?.value).toEqual(rule);
    expect(entry('city', 'nyc-district-attorney-new-york').term_start?.citation).toBe(
      'N.Y. Public Officers Law § 4',
    );
  });
});
