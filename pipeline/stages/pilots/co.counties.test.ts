// Colorado's counties fragment, alone (D-950, D-951): checked as a fragment, merged with the
// smallest sections of the fixture template, validated with the counties part composed alone on
// the federal holiday list, and expanded over saved units: the Adams, Gilpin, Jefferson and Pitkin
// county units, and the city and county of Denver, which holds the 2nd judicial district's attorney
// and its charter Clerk and Recorder (extension entries of the municipal type). Every expected
// value is written by hand from the fragment, the saved units and the cited sections; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coRules } from '@citizenrun/rules/states/co';
import {
  CO_COUNTY_DENVER,
  CO_COUNTY_PARTISAN,
  coCountiesPart,
} from '@citizenrun/rules/states/co/counties';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'counties.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'counties');
/** The municipal family writes the `municipality` type; this fragment extends it for Denver. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const ADAMS = 'census:161306';
const GILPIN = 'census:193120';
const JEFFERSON = 'census:123711';
const PITKIN = 'census:123719';
const DENVER = 'census:194647';

const federal = (year: number) => ({ state: 'CO', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Colorado part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !coCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !coCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'CO', holidays: federal, parts: [coCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let counties: PilotRun;
let denver: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  template = whole.template;
  rules = withStubbedIds(template);
  dir = await mkdtemp(join(tmpdir(), 'co-counties-'));
  const templatePath = join(dir, 'co.yaml');
  await writeFile(templatePath, whole.text);
  const run = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(join(UNITS, folder)),
      today: TODAY,
      now: NOW,
    });
  counties = await run('four-counties');
  denver = await run('denver');
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Each office of a unit as `type | title | seats | seats up next | placeholder | district`. */
function officeRows(run: PilotRun, unit: string): string[] {
  return officesOf(run, unit).map((o) =>
    [
      o.office_type_id,
      o.title,
      String(o.seats),
      String(o.seats_up_next),
      String(o.placeholder),
      o.district_key,
    ].join(' | '),
  );
}

function officeTitled(run: PilotRun, unit: string, title: string) {
  const found = officesOf(run, unit).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(run: PilotRun, unit: string, title: string): string[] {
  return electionsOf(run, officeTitled(run, unit, title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

/** The six row officers 1-4-206 elects in every county, elected in 2026 within the window. */
function rowOfficers(name: string, district: string): string[] {
  return [
    `county-assessor | ${name} Assessor | 1 | 1 | false | ${district}`,
    `county-clerk | ${name} Clerk and Recorder | 1 | 1 | false | ${district}`,
    `county-row-other | ${name} Coroner | 1 | 1 | false | ${district}`,
    `sheriff | ${name} Sheriff | 1 | 1 | false | ${district}`,
    `county-row-other | ${name} Surveyor | 1 | 1 | false | ${district}`,
    `county-treasurer | ${name} Treasurer | 1 | 1 | false | ${district}`,
  ];
}

const EVEN_2026 = [
  '2026-06-30 primary democratic',
  '2026-06-30 primary republican',
  '2026-11-03 general',
];
const EVEN_2028 = [
  '2028-06-27 primary democratic',
  '2028-06-27 primary republican',
  '2028-11-07 general',
];

function countyOffices() {
  const county = template.government_types.find((t) => t.key === 'county');
  if (county === undefined) {
    throw new Error('no county government type');
  }
  return county.offices;
}

function municipalOffices() {
  return template.government_types.find((t) => t.key === 'municipality')?.offices ?? [];
}

function entry(key: string) {
  const found = countyOffices().find((o) => o.key === key);
  if (found === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return found;
}

describe('Colorado counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'CO' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = countyOffices();
    expect(offices).toHaveLength(36);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([CO_COUNTY_PARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([CO_COUNTY_PARTISAN]);
    // Denver's extension entries: its district attorney on the partisan ballot, its charter Clerk
    // and Recorder on the city's own election.
    const denverEntries = municipalOffices();
    expect(denverEntries.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['district-attorney-2', CO_COUNTY_PARTISAN, CO_COUNTY_PARTISAN],
      ['denver-clerk-and-recorder', CO_COUNTY_DENVER, CO_COUNTY_DENVER],
    ]);
    expect(coCountiesPart.schedules).toEqual([CO_COUNTY_PARTISAN, CO_COUNTY_DENVER]);
    expect(coCountiesPart.trackSets).toEqual([CO_COUNTY_PARTISAN, CO_COUNTY_DENVER]);
    // County officers' salaries are fixed by category for the statutory counties (30-2-102); home
    // rule counties and the cities and counties set their own.
    expect(template.county_pay).toBe('mixed');
    expect(coCountiesPart.countyPay).toBeDefined();
  });

  it('every county elects its row officers every four years from 2022', () => {
    const rows = [
      ['county-clerk-and-recorder', 'county-clerk', '{jurisdiction} Clerk and Recorder'],
      ['county-treasurer', 'county-treasurer', '{jurisdiction} Treasurer'],
      ['county-assessor', 'county-assessor', '{jurisdiction} Assessor'],
      ['sheriff', 'sheriff', '{jurisdiction} Sheriff'],
      ['county-coroner', 'county-row-other', '{jurisdiction} Coroner'],
      ['county-surveyor', 'county-row-other', '{jurisdiction} Surveyor'],
    ];
    for (const [key, type, title] of rows) {
      const office = entry(key ?? '');
      expect([office.office_type, office.title, office.applies_to], key).toEqual([
        type,
        title,
        {
          name_pattern: '^(?!Pitkin County$).*$',
          population_min: null,
          population_max: null,
        },
      ]);
      expect(office.seats.count?.value, key).toBe(1);
      // 1-4-206: "At the general election in 1982 and every four years thereafter".
      expect(office.stagger, key).toEqual([{ group: 'A', seats: 1, every: 4, first: 2022 }]);
      expect(office.term_years?.value, key).toBe(4);
      expect(office.pay, key).toEqual({ rule: 'county_pay' });
    }
  });

  it('commission sizes follow the statute, the county and the placeholder entry', () => {
    // 1-4-205(2): three commissioners below 70,000, one elected in 1982 and two in 1984, every four.
    const three = entry('county-commission');
    expect(three.applies_to).toEqual({
      name_pattern: '^(?!Pitkin County$).*$',
      population_min: null,
      population_max: 69999,
    });
    expect([three.seats.arrangement, three.seats.count?.value, three.body_size?.value]).toEqual([
      'at_large',
      3,
      3,
    ]);
    expect(three.stagger).toEqual([
      { group: 'A', seats: 1, every: 4, first: 2022 },
      { group: 'B', seats: 2, every: 4, first: 2024 },
    ]);
    // Adams and El Paso counties publish five commissioners elected from districts.
    for (const [key, name] of [
      ['county-commission-adams', '^Adams County$'],
      ['county-commission-el-paso', '^El Paso County$'],
    ] as const) {
      const five = entry(key);
      expect(five.applies_to?.name_pattern).toBe(name);
      expect([
        five.seats.arrangement,
        five.seats.district_count?.value,
        five.seats.label_pattern,
      ]).toEqual(['by_district', 5, 'District {n}']);
    }
    // Every other non-Pitkin county (70,000 or more) gets the placeholder
    // entry's one office: the statute lets such a county have three or five (1-4-205(3)(a)).
    const other = entry('county-commission-other');
    expect([other.placeholder, other.applies_to, other.seats.count, other.body_size]).toEqual([
      true,
      {
        name_pattern: '^(?!Pitkin County$).*$',
        population_min: null,
        population_max: null,
      },
      null,
      null,
    ]);
    expect(other.stagger).toEqual([]);
    expect(other.term_years?.value).toBe(4);
  });

  it('district attorneys sit on their judicial district', () => {
    const attorneys = countyOffices().filter((o) => o.office_type === 'district-attorney');
    // Twenty-three judicial districts (13-5-101); the second is the city and county of Denver, a
    // unit outside the county government type, so its attorney is an extension entry of the
    // municipal type, narrowed to Denver.
    expect(attorneys).toHaveLength(22);
    const second = municipalOffices().find((o) => o.key === 'district-attorney-2');
    expect([second?.applies_to?.name_pattern, second?.district]).toEqual([
      '^Denver city$',
      { county_union: 'co-judicial-district-2' },
    ]);
    const sets = new Map(template.county_sets.map((set) => [set.id, set]));
    for (const office of attorneys) {
      const union = office.district?.county_union ?? '';
      const set = sets.get(union);
      expect(set, office.key).toBeDefined();
      expect(office.stagger, office.key).toEqual([{ group: 'A', seats: 1, every: 4, first: 2024 }]);
    }
    const first = entry('district-attorney-1');
    expect([first.title, first.applies_to?.name_pattern, first.district]).toEqual([
      'District Attorney, 1st Judicial District',
      '^Gilpin County$',
      { county_union: 'co-judicial-district-1' },
    ]);
    expect(sets.get('co-judicial-district-1')?.counties).toEqual(['08047', '08059']);
    // The seventeenth: Adams County and the city and county of Broomfield.
    expect(sets.get('co-judicial-district-17')?.counties).toEqual(['08001', '08014']);
    expect(sets.get('co-judicial-district-23')?.counties).toEqual(['08035', '08039', '08073']);
    // 13-5-103(1): "The second judicial district shall be composed of the city and county of Denver."
    expect(sets.get('co-judicial-district-2')?.counties).toEqual(['08031']);
    // Every county of the state, Denver and Broomfield among them, stands in exactly one set.
    const all = template.county_sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(64);
    expect(new Set(all).size).toBe(64);
  });

  it('each county entry is elected on the partisan ballot', () => {
    for (const office of countyOffices()) {
      expect(office.partisan?.value, office.key).toBe(true);
      expect(office.partisan?.citation, office.key).toBe(
        office.key.startsWith('pitkin-')
          ? 'Pitkin County Home Rule Charter §§ 6.2.1–6.2.4'
          : 'C.R.S. 1-4-101(3)',
      );
    }
  });

  it('each saved unit expands to its offices', () => {
    // Gilpin (5,963 people): the three-member board of 1-4-205(2), one office of three seats, two
    // up in 2028 (group B); the row officers; the 1st district's attorney, anchored on Gilpin.
    expect(officeRows(counties, GILPIN)).toEqual([
      'county-assessor | Gilpin County Assessor | 1 | 1 | false | tiger:county:08047',
      'county-commission | Gilpin County Board of County Commissioners | 3 | 2 | false | tiger:county:08047',
      'county-clerk | Gilpin County Clerk and Recorder | 1 | 1 | false | tiger:county:08047',
      'county-row-other | Gilpin County Coroner | 1 | 1 | false | tiger:county:08047',
      'district-attorney | District Attorney, 1st Judicial District | 1 | 1 | false | county_union:CO:co-judicial-district-1',
      'sheriff | Gilpin County Sheriff | 1 | 1 | false | tiger:county:08047',
      'county-row-other | Gilpin County Surveyor | 1 | 1 | false | tiger:county:08047',
      'county-treasurer | Gilpin County Treasurer | 1 | 1 | false | tiger:county:08047',
    ]);
    // Adams: its five commissioners by district (the county's own page), on parent_fallback
    // districts; the row officers; the 17th district's attorney, anchored on Adams.
    const adams = officeRows(counties, ADAMS);
    expect(adams.filter((row) => row.startsWith('county-commission'))).toEqual(
      [1, 2, 3, 4, 5].map(
        (n) =>
          `county-commission | Adams County Commissioner, District ${String(n)} | 1 | null | false | parent_fallback:${ADAMS}:district-${String(n)}`,
      ),
    );
    expect(adams.filter((row) => !row.startsWith('county-commission')).sort()).toEqual(
      [
        ...rowOfficers('Adams County', 'tiger:county:08001'),
        'district-attorney | District Attorney, 17th Judicial District | 1 | 1 | false | county_union:CO:co-judicial-district-17',
      ].sort(),
    );
    // Jefferson (578,533): the six statutory row officers and the placeholder commission;
    // home rule Pitkin elects commission, assessor, clerk and recorder, and sheriff under its
    // charter (coroner, surveyor, and treasurer are appointed). Neither anchors a district
    // attorney (the 1st is Gilpin's, the 9th Garfield's).
    expect(officeRows(counties, JEFFERSON).sort(), 'Jefferson County').toEqual(
      [
        ...rowOfficers('Jefferson County', 'tiger:county:08059'),
        'county-commission | Jefferson County Board of County Commissioners | 1 | null | true | tiger:county:08059',
      ].sort(),
    );
    expect(officeRows(counties, PITKIN).sort(), 'Pitkin County').toEqual(
      [
        'county-assessor | Pitkin County Assessor | 1 | 1 | false | tiger:county:08097',
        'county-clerk | Pitkin County Clerk and Recorder | 1 | 1 | false | tiger:county:08097',
        'county-commission | Pitkin County Board of County Commissioners | 1 | null | true | tiger:county:08097',
        'sheriff | Pitkin County Sheriff | 1 | 1 | false | tiger:county:08097',
      ].sort(),
    );
  });

  it("district attorneys sit on their judicial district's counties", () => {
    // The 1st district's attorney is Gilpin's office on the union of Gilpin and Jefferson, the
    // 17th's Adams's on the union of Adams and Broomfield; Jefferson holds no attorney of its own.
    const unions = new Set(counties.expand.districts.map((d) => d.source_key));
    expect(unions.has('county_union:CO:co-judicial-district-1')).toBe(true);
    expect(unions.has('county_union:CO:co-judicial-district-17')).toBe(true);
    expect(
      officesOf(counties, JEFFERSON).filter((o) => o.office_type_id === 'district-attorney'),
    ).toEqual([]);
    // Denver: the 2nd district is the city and county alone (13-5-103(1)).
    expect(officeRows(denver, DENVER)).toEqual([
      'county-clerk | Denver Clerk and Recorder | 1 | 1 | false | tiger:place:0820000',
      'district-attorney | District Attorney, 2nd Judicial District | 1 | 1 | false | county_union:CO:co-judicial-district-2',
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // Adams has its own sourced board (five by district) and gets nothing from the placeholder
    // entry; Jefferson has no sourced count and gets exactly one office from it.
    expect(officesOf(counties, ADAMS).filter((o) => o.placeholder)).toEqual([]);
    const jefferson = officesOf(counties, JEFFERSON).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(jefferson).toHaveLength(1);
    const [board] = jefferson;
    expect([board?.placeholder, board?.seats, board?.seats_up_next, board?.district_key]).toEqual([
      true,
      1,
      null,
      'tiger:county:08059',
    ]);
    // No field_meta for its seats (PIPE-expand step 2); the partisan and term_years values keep their citations.
    expect(Object.keys(board?.field_meta ?? {})).toEqual(['partisan', 'term_years']);
    // Its elections are the schedule's: every even year in the window (the entry has no stagger).
    expect(dates(counties, JEFFERSON, 'Jefferson County Board of County Commissioners')).toEqual([
      ...EVEN_2026,
      ...EVEN_2028,
    ]);
  });

  it('uses state filing for judicial district attorneys, distinct from Denver’s charter clerk', () => {
    for (const [title, recipient] of [
      ['District Attorney, 2nd Judicial District', 'Colorado Secretary of State'],
      ['Denver Clerk and Recorder', 'Denver Elections Division'],
    ] as const) {
      const office = officeTitled(denver, DENVER, title);
      const general = electionsOf(denver, office.slug).find((e) => e.kind === 'general');
      const tracks = tracksOf(denver, general?.source_key ?? '');
      expect(tracks.map((t) => t.where_to_file)).toEqual([recipient, recipient]);
    }
  });

  it('elections follow the schedules', () => {
    // The window holds 2026 and 2028. Row officers: 1982 and every four years (2026, 2030).
    expect(dates(counties, GILPIN, 'Gilpin County Sheriff')).toEqual([
      ...EVEN_2026,
      '2030-06-25 primary democratic',
      '2030-06-25 primary republican',
      '2030-11-05 general',
    ]);
    // Gilpin's board: one seat in 2026 (group A), two in 2028 (group B).
    expect(dates(counties, GILPIN, 'Gilpin County Board of County Commissioners')).toEqual([
      ...EVEN_2026,
      ...EVEN_2028,
    ]);
    // District attorneys: 2024 and every four years.
    expect(dates(counties, GILPIN, 'District Attorney, 1st Judicial District')).toEqual(EVEN_2028);
    expect(dates(denver, DENVER, 'District Attorney, 2nd Judicial District')).toEqual(EVEN_2028);
    // Adams's five-member board: no cycle is cited, so no election.
    expect(dates(counties, ADAMS, 'Adams County Commissioner, District 1')).toEqual([]);
    // Denver's Clerk and Recorder: the April 2027 municipal election and its June run-off.
    expect(dates(denver, DENVER, 'Denver Clerk and Recorder')).toEqual([
      '2027-04-06 general',
      '2027-06-01 general_runoff',
    ]);
    const [general] = electionsOf(
      denver,
      officeTitled(denver, DENVER, 'Denver Clerk and Recorder').slug,
    );
    expect(
      tracksOf(denver, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['nonpartisan', '2026-12-16', '2027-01-21'],
      ['write_in', null, '2027-03-22'],
    ]);
  });
});

// The statute pass (D-942): powers and term starts of the county offices, read on the merged
// template (data/templates/co/) and expanded with the composed Colorado module over the same saved
// units. Every expected value is written by hand from the fragment and the cited sections.
describe('Colorado statute pass, county', () => {
  const TITLE = (n: string) =>
    `https://content.leg.colorado.gov/sites/default/files/images/olls/crs2024-title-${n}.pdf`;
  const CHARTER =
    'https://www.denvergov.org/files/assets/public/v/1/city-council/documents/denvercitycharter.pdf';
  /** C.R.S. 1-1-201 and 1-1-203: the second Tuesday of January next after the election. */
  const SECOND_TUESDAY_OF_JANUARY = {
    month: 1,
    day: null,
    nth_weekday: { n: 2, weekday: 'tue' },
    year_offset: 1,
  };
  const COMMISSION_POWERS: [string, number, string][] = [
    ['zoning-land-use', 3, TITLE('30')],
    ['building-energy-codes', 2, TITLE('30')],
    ['tax-abatements', 3, TITLE('30')],
    ['local-wage-labor-standards', 3, TITLE('08')],
    ['police-jail-budget', 2, TITLE('30')],
    ['public-health-programs', 2, TITLE('25')],
    ['local-transport-funding', 2, TITLE('43')],
    ['property-tax-levy', 2, TITLE('39')],
    ['public-employee-bargaining', 2, TITLE('30')],
    ['assessment-appeals', 2, TITLE('39')],
  ];
  const TEMPLATE_FOLDER = join(repoRoot(), 'data', 'templates', 'co');

  let merged: StateTemplate;
  let fourCounties: PilotRun;
  let denverCity: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE_FOLDER);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules: coRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
    }
    merged = result.template;
    const run = async (folder: string) =>
      runPilotExpansion({
        templatePath: TEMPLATE_FOLDER,
        rules: coRules,
        units: await loadPilotUnits(join(UNITS, folder)),
        today: TODAY,
        now: NOW,
      });
    fourCounties = await run('four-counties');
    denverCity = await run('denver');
  }, 120_000);

  function mergedEntry(key: string) {
    const found = merged.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return only;
  }

  const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
    String(a[0]).localeCompare(String(b[0]));

  /**
   * The power rows the expansion wrote for one office, as `[power, relevance, quote, source]`,
   * ordered by power id as the stage writes them.
   */
  function powerRowsOf(run: PilotRun, unit: string, title: string) {
    const office = officeTitled(run, unit, title);
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  /** The entry's powers in the same shape and order. */
  function entryRows(key: string) {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // Every board of county commissioners carries the same ten sections, in the order written.
    for (const key of [
      'county-commission',
      'county-commission-adams',
      'county-commission-el-paso',
      'county-commission-other',
    ]) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.source_url]),
        key,
      ).toEqual(COMMISSION_POWERS);
    }
    expect(
      powerRowsOf(fourCounties, GILPIN, 'Gilpin County Board of County Commissioners'),
    ).toEqual(entryRows('county-commission'));
    expect(powerRowsOf(fourCounties, ADAMS, 'Adams County Commissioner, District 3')).toEqual(
      entryRows('county-commission-adams'),
    );
    // One office of each other core type of the family, on Gilpin's unit and Denver's.
    const single: [PilotRun, string, string, string, string, number, string][] = [
      [fourCounties, GILPIN, 'Gilpin County Sheriff', 'sheriff', 'jail-and-patrol', 3, TITLE('30')],
      [
        fourCounties,
        GILPIN,
        'Gilpin County Clerk and Recorder',
        'county-clerk-and-recorder',
        'election-administration',
        3,
        TITLE('01'),
      ],
      [
        fourCounties,
        GILPIN,
        'Gilpin County Treasurer',
        'county-treasurer',
        'public-fund-investment',
        2,
        TITLE('30'),
      ],
      [
        fourCounties,
        GILPIN,
        'Gilpin County Assessor',
        'county-assessor',
        'property-assessment',
        3,
        TITLE('39'),
      ],
      [
        fourCounties,
        GILPIN,
        'District Attorney, 1st Judicial District',
        'district-attorney-1',
        'charging-decisions',
        3,
        TITLE('16'),
      ],
      [
        denverCity,
        DENVER,
        'District Attorney, 2nd Judicial District',
        'district-attorney-2',
        'charging-decisions',
        3,
        TITLE('16'),
      ],
      [
        denverCity,
        DENVER,
        'Denver Clerk and Recorder',
        'denver-clerk-and-recorder',
        'election-administration',
        3,
        CHARTER,
      ],
    ];
    for (const [run, unit, title, key, power, relevance, source] of single) {
      const rows = powerRowsOf(run, unit, title);
      expect(
        rows.map(([id, rel, , url]) => [id, rel, url]),
        title,
      ).toEqual([[power, relevance, source]]);
      expect(rows, title).toEqual(entryRows(key));
    }
    // The sheriff's row quotes C.R.S. 30-10-511 itself.
    expect(powerRowsOf(fourCounties, GILPIN, 'Gilpin County Sheriff')[0]?.[2]).toBe(
      'the sheriff shall have charge and custody of the jails of the county, and of the prisoners in the jails, and shall supervise them himself or herself or through a deputy or jailer.',
    );
    // Every district attorney carries the same section of title 16.
    const attorneys = merged.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.office_type === 'district-attorney');
    expect(attorneys).toHaveLength(23);
    for (const office of attorneys) {
      expect(
        office.powers.map((p) => [p.power, p.relevance, p.citation]),
        office.key,
      ).toEqual([['charging-decisions', 3, 'C.R.S. 16-5-208']]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The coroner and the surveyor (county-row-other) have no national defaults; each carries its
    // cited statutory power.
    expect(powerRowsOf(fourCounties, GILPIN, 'Gilpin County Coroner')).toEqual([
      [
        'jail-and-patrol',
        1,
        'When there is no sheriff in any county, it is the duty of the coroner to exercise all the powers and duties of the sheriff of his county until a sheriff is appointed or elected and qualified; and when the sheriff for any cause is committed to the jail of his county, the coroner shall be keeper of such jail during the time the sheriff remains a prisoner.',
        'https://olls.info/crs/crs2026-title-30.htm',
      ],
    ]);
    expect(powerRowsOf(fourCounties, GILPIN, 'Gilpin County Surveyor')).toEqual([
      [
        'zoning-land-use',
        1,
        'To represent the county in boundary disputes between adjoining counties pursuant to section 30-6-110, and in section or quarter corner disputes pursuant to section 30-10-906, and to locate lost, destroyed, or disputed corners and boundaries pursuant to section 38-44-104;',
        'https://olls.info/crs/crs2026-title-30.htm',
      ],
    ]);
    expect(
      mergedEntry('county-coroner').powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([['jail-and-patrol', 1, 'C.R.S. § 30-10-604']]);
    expect(
      mergedEntry('county-surveyor').powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([['zoning-land-use', 1, 'C.R.S. § 30-10-903(1)(a)']]);
    // The clerk's list replaces the type's two defaults: election-rules-enforcement, which no county
    // section grants, is not carried.
    const clerk = powerRowsOf(fourCounties, GILPIN, 'Gilpin County Clerk and Recorder');
    expect(clerk.map(([id]) => id)).toEqual(['election-administration']);
    // A placeholder office carries no powers, whatever its entry lists (PIPE-expand).
    const placeholder = officesOf(fourCounties, JEFFERSON).filter((o) => o.placeholder);
    expect(placeholder).toHaveLength(1);
    expect(
      fourCounties.expand.officePowers.filter((p) => p.office_key === placeholder[0]?.slug),
    ).toEqual([]);
  });

  it('terms start as the law says', () => {
    // C.R.S. 1-1-201: county officers' terms begin on the second Tuesday of January next after the
    // election; 1-1-203 the same day for every office the law gives no other.
    for (const key of [
      'county-commission',
      'county-commission-adams',
      'county-commission-el-paso',
      'county-commission-other',
      'county-clerk-and-recorder',
      'county-treasurer',
      'county-assessor',
      'sheriff',
      'county-coroner',
      'county-surveyor',
    ]) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        SECOND_TUESDAY_OF_JANUARY,
        'C.R.S. 1-1-201',
        TITLE('01'),
      ]);
    }
    const sheriff = mergedEntry('sheriff').term_start;
    // The 2026 general elects the row officers; the terms begin on Tuesday 12 January 2027.
    expect(sheriff === null ? null : termStartDate(sheriff.value, 2026)).toBe('2027-01-12');
    for (const n of Array.from({ length: 23 }, (_, i) => i + 1)) {
      const key = `district-attorney-${String(n)}`;
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([
        SECOND_TUESDAY_OF_JANUARY,
        'C.R.S. 1-1-203',
      ]);
    }
    // The attorneys elected in 2028 take office on Tuesday 9 January 2029.
    const attorney = mergedEntry('district-attorney-1').term_start;
    expect(attorney === null ? null : termStartDate(attorney.value, 2028)).toBe('2029-01-09');
    // Denver's Clerk and Recorder: the city's posted charter predates the amendment that moved the
    // city's election, so its term start is not written.
    expect(mergedEntry('denver-clerk-and-recorder').term_start).toBeNull();
  });
});
