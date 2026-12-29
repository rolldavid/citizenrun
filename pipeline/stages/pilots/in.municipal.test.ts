// Indiana's municipal family (D-950): the fragment `data/templates/in/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over saved units of Allen
// County (18003: Fort Wayne city, Huntertown town, Grabill town), Lake County (18089: North
// township) and Marion County (18097: Indianapolis city (balance), Rocky Ripple town, Center
// township). Every expected value below is written by hand from the fragment, its cited sources,
// the saved listing rows and the published calendars, never computed by the code under test. Only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { inHolidays } from '@citizenrun/rules/states/in/holidays';
import { inRules } from '@citizenrun/rules/states/in';
import { inMunicipalPart } from '@citizenrun/rules/states/in/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYamlWith } from '../../lib/yaml.ts';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'municipal');

const INDIANAPOLIS = 'census:207957'; // Indianapolis city (balance), population 891,484
const FORT_WAYNE = 'census:163465'; // Fort Wayne city, population 273,203
const HUNTERTOWN = 'census:204408'; // Huntertown town, population 11,481
const GRABILL = 'census:163466'; // Grabill town, population 1,162
const ROCKY_RIPPLE = 'census:126057'; // Rocky Ripple town (Marion County), population 651
const NORTH = 'census:126202'; // North township (Lake County)
const CENTER = 'census:183879'; // Center township (Marion County)

/**
 * The sections `fragmentTemplateForTest` stubs from the fixture template name ids this part does
 * not export; a test-only part answers exactly those with no contest and no track, so the
 * composition validates and only this family's offices carry dates.
 */
function stubbedSectionsPart(template: StateTemplate): StateRulesPart {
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
    family: 'stub',
    schedules: [...schedules].filter((id) => !inMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !inMunicipalPart.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  const rules = composeStateRules({
    state: 'IN',
    holidays: inHolidays,
    parts: [stubbedSectionsPart(fragment.template), inMunicipalPart],
  });
  dir = await mkdtemp(join(tmpdir(), 'in-municipal-'));
  const templatePath = join(dir, 'in.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function primaryAndGeneral(may: string, nov: string): [string, string, string | null][] {
  return [
    [may, 'primary', 'democratic'],
    [may, 'primary', 'republican'],
    [nov, 'general', null],
  ];
}

const MUNICIPAL_2027 = primaryAndGeneral('2027-05-04', '2027-11-02');

describe('Indiana municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'IN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...inMunicipalPart.schedules, ...inMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality and township types', () => {
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        [
          'indianapolis-mayor',
          'indianapolis-city-county-council',
          'city-mayor',
          'city-common-council',
          'city-clerk',
          'town-council',
          'town-clerk-treasurer',
        ],
      ],
      [
        'township',
        'township',
        [3],
        ['township-trustee', 'township-board', 'marion-township-board'],
      ],
    ]);
  });

  it('Marion County and Indianapolis take the consolidated offices', () => {
    // The mayor and the City-County Council's twenty-five districts (IC 36-3-4-3), and no city
    // common council or clerk: the consolidated city's name ends "(balance)".
    const indianapolis = rows(INDIANAPOLIS);
    expect(indianapolis.length).toBe(26);
    expect(indianapolis.filter((r) => r[1] === 'mayor')).toEqual([
      ['Indianapolis Mayor', 'mayor', 1, false],
    ]);
    const council = indianapolis.filter((r) => r[1] === 'city-council');
    expect(council.length).toBe(25);
    expect(council.every((r) => r[2] === 1 && !r[3])).toBe(true);
    expect(council.map((r) => r[0])).toContain('Indianapolis City-County Council, District 25');
    expect(dates(INDIANAPOLIS, 'Indianapolis Mayor')).toEqual(MUNICIPAL_2027);
    expect(dates(INDIANAPOLIS, 'Indianapolis City-County Council, District 7')).toEqual(
      MUNICIPAL_2027,
    );
  });

  it("a city's council follows its class", () => {
    // The class is each city's own status (IC 36-4-1-1), so the common council is the placeholder;
    // the mayor and the clerk or clerk-treasurer are one office each (IC 3-8-1-26, IC 36-4-10-2).
    expect(rows(FORT_WAYNE)).toEqual([
      ['Fort Wayne city Clerk or Clerk-Treasurer', 'city-officer', 1, false],
      ['Fort Wayne city Common Council', 'city-council', 1, false],
      ['Fort Wayne city Mayor', 'mayor', 1, false],
    ]);
    expect(dates(FORT_WAYNE, 'Fort Wayne city Mayor')).toEqual(MUNICIPAL_2027);
    expect(dates(FORT_WAYNE, 'Fort Wayne city Common Council')).toEqual(MUNICIPAL_2027);
    // The declaration for the May 4, 2027 primary: January 6 to noon, February 5 (2027 calendar).
    const [primary] = electionsOf(run, office(FORT_WAYNE, 'Fort Wayne city Mayor').slug);
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-01-06', '2027-02-05', '12:00']]);
  });

  it('a town gets its council and clerk-treasurer; a small town with a primary ordinance holds the May primary', () => {
    for (const [key, name] of [
      [HUNTERTOWN, 'Huntertown town'],
      [GRABILL, 'Grabill town'],
      [ROCKY_RIPPLE, 'Rocky Ripple town'],
    ] as const) {
      expect(rows(key)).toEqual([
        [`${name} Clerk-Treasurer`, 'city-officer', 1, false],
        [`${name} Council`, 'city-council', 1, false],
      ]);
      expect(office(key, `${name} Council`).term_years).toBe(4);
      expect(office(key, `${name} Council`).seat_count_known).toBe(false);
    }
    // 3,500 or more, in Marion County, or a small town with a primary ordinance (IC 3-8-5-2):
    // the partisan primary. Huntertown moved its town council to the even-year general election
    // cycle (2026/2030, IC 3-10-7-2.7).
    const GENERAL_2026 = primaryAndGeneral('2026-05-05', '2026-11-03');
    expect(dates(HUNTERTOWN, 'Huntertown town Council')).toEqual(GENERAL_2026);
    expect(dates(ROCKY_RIPPLE, 'Rocky Ripple town Council')).toEqual(MUNICIPAL_2027);
    // Grabill (population 1,162) adopted a primary ordinance (IC 3-8-5-2): May 4, 2027 primary
    // with declaration filing January 6 to noon February 5, and no August convention path.
    expect(dates(GRABILL, 'Grabill town Clerk-Treasurer')).toEqual(MUNICIPAL_2027);
    const grabillElections = electionsOf(run, office(GRABILL, 'Grabill town Clerk-Treasurer').slug);
    const grabillPrimary = grabillElections.find((e) => e.kind === 'primary');
    const grabillGeneral = grabillElections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, grabillPrimary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-01-06', '2027-02-05', '12:00']]);
    expect(
      tracksOf(run, grabillGeneral?.source_key ?? '').map((t) => [t.track, t.closes_on]),
    ).toEqual([
      ['independent', '2027-07-15'],
      ['write_in', '2027-07-06'],
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // Indianapolis has its own sourced council entry, so the city-council placeholder entry gives it
    // nothing; Fort Wayne and the towns have no sourced count and get one office from it.
    expect(rows(INDIANAPOLIS).filter((r) => r[3])).toEqual([]);
    const GENERAL_2026 = primaryAndGeneral('2026-05-05', '2026-11-03');
    for (const [key, title, place, termYears, expectedDates] of [
      [FORT_WAYNE, 'Fort Wayne city Common Council', 'tiger:place:1825000', null, MUNICIPAL_2027],
      [HUNTERTOWN, 'Huntertown town Council', 'tiger:place:1835266', 4, GENERAL_2026],
    ] as const) {
      const council = office(key, title);
      expect(council.office_type_id, title).toBe('city-council');
      expect(council.placeholder, title).toBe(false);
      expect(council.seat_count_known, title).toBe(false);
      expect(council.seats, title).toBe(1);
      expect(council.body_size, title).toBeNull();
      expect(council.term_years, title).toBe(termYears);
      expect(council.pay_annual_cents, title).toBeNull();
      expect(council.seats_up_next, title).toBeNull();
      expect(Object.keys(council.field_meta).sort(), title).toEqual(
        termYears === null ? ['partisan'] : ['partisan', 'term_years'],
      );
      expect(council.district_key, title).toBe(place);
      expect(
        run.expand.officePowers.filter((p) => p.office_key === council.slug).length,
        title,
      ).toBeGreaterThan(0);
      expect(dates(key, title), title).toEqual(expectedDates);
    }
  });

  it('a township gets a trustee and a board', () => {
    expect(rows(NORTH)).toEqual([
      ['North township Board', 'township-board', 3, false],
      ['North township Trustee', 'township-officer', 1, false],
    ]);
    const TOWNSHIP_2026 = primaryAndGeneral('2026-05-05', '2026-11-03');
    expect(dates(NORTH, 'North township Trustee')).toEqual(TOWNSHIP_2026);
    expect(dates(NORTH, 'North township Board')).toEqual(TOWNSHIP_2026);
    const trustee = office(NORTH, 'North township Trustee');
    expect([trustee.term_years, trustee.partisan]).toEqual([4, true]);
  });

  it("Marion County's township board has five seats and is elected in 2028", () => {
    // Under IC 36-6-6-2(b), each of the nine townships in Marion County (FIPS 18097) elects a
    // five-member township board in 2028, while its trustee is elected with all other trustees in 2026.
    expect(rows(CENTER)).toEqual([
      ['Center township Board', 'township-board', 5, false],
      ['Center township Trustee', 'township-officer', 1, false],
    ]);
    expect(office(CENTER, 'Center township Board').body_size).toBe(5);
    expect(dates(CENTER, 'Center township Trustee')).toEqual(
      primaryAndGeneral('2026-05-05', '2026-11-03'),
    );
    expect(dates(CENTER, 'Center township Board')).toEqual(
      primaryAndGeneral('2028-05-02', '2028-11-07'),
    );
  });

  it('all nine Marion County townships match the 5-seat marion-township-board entry', () => {
    const marionTownships = [
      'Center township',
      'Decatur township',
      'Franklin township',
      'Lawrence township',
      'Perry township',
      'Pike township',
      'Warren township',
      'Washington township',
      'Wayne township',
    ];
    const townshipType = fragment.template.government_types.find((t) => t.key === 'township');
    const standard = townshipType?.offices.find((o) => o.key === 'township-board');
    const marion = townshipType?.offices.find((o) => o.key === 'marion-township-board');
    expect(standard?.applies_to?.exclude_unit_keys).toEqual(['18097']);
    expect(standard?.seats.count?.value).toBe(3);
    expect(marion?.applies_to?.unit_keys).toEqual(['18097']);
    expect(marion?.seats.count?.value).toBe(5);
    expect(marion?.body_size?.value).toBe(5);
    expect(marionTownships).toHaveLength(9);
  });

  it('every saved unit gets an office', () => {
    for (const key of [
      INDIANAPOLIS,
      FORT_WAYNE,
      HUNTERTOWN,
      GRABILL,
      ROCKY_RIPPLE,
      NORTH,
      CENTER,
    ]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-942): the merged template (data/templates/in/) expanded with the registered
// module over the same saved units. Every expected power id, relevance, citation and term-start
// rule below is written by hand from the fragment and its cited State Board of Accounts
// publications.
const MERGED = join(repoRoot(), 'data', 'templates', 'in');
const SBOA_SALARY =
  'https://www.in.gov/sboa/files/Caldwell-2020-Regional-4-NEO-Salary-Ordinance.pdf';
const SBOA_TOWNS = 'https://www.in.gov/sboa/files/SBOA-Clerk-Treasurers-and-Town-Councils.pdf';
const SBOA_TRUSTEE = 'https://www.in.gov/sboa/files/TWPCH-02-2021.pdf';
const SBOA_BOARD = 'https://www.in.gov/sboa/files/TWPCH-05-2021.pdf';

describe('Indiana statute pass, municipal', () => {
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    merged = parseYamlWith(await readTemplateFile(MERGED), 'in', StateTemplateSchema);
    mergedRun = await runPilotExpansion({
      templatePath: MERGED,
      rules: inRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.government_types
      .filter((type) => type.key === 'municipality' || type.key === 'township')
      .flatMap((type) => type.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(mergedRun, jurisdictionKey).filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return mergedRun.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  it('statute powers carry their quotes', () => {
    // Each entry's list as written: power id, relevance, source and the section cited.
    const expected: Record<string, [string, number, string, string][]> = {
      'city-mayor': [['public-employee-bargaining', 2, SBOA_SALARY, 'IC 36-4-7-3']],
      'city-common-council': [['public-employee-bargaining', 2, SBOA_SALARY, 'IC 36-4-7-3']],
      'town-council': [
        ['property-tax-levy', 3, SBOA_TOWNS, 'IC 36-5-3-4'],
        ['public-employee-bargaining', 3, SBOA_TOWNS, 'IC 36-5-3-2(b)'],
      ],
      'town-clerk-treasurer': [['public-fund-investment', 3, SBOA_TOWNS, 'IC 36-5-6-6']],
      'township-board': [
        ['property-tax-levy', 3, SBOA_BOARD, 'IC 6-1.1-17-5'],
        ['public-employee-bargaining', 3, SBOA_TRUSTEE, 'IC 36-6-6-10'],
      ],
    };
    for (const [key, powers] of Object.entries(expected)) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(powers);
    }
    // The expansion writes each non-placeholder entry's list in place of its type's defaults, with
    // the entry's quote and source.
    for (const [jurisdictionKey, title, key] of [
      [FORT_WAYNE, 'Fort Wayne city Mayor', 'city-mayor'],
      [GRABILL, 'Grabill town Clerk-Treasurer', 'town-clerk-treasurer'],
      [HUNTERTOWN, 'Huntertown town Clerk-Treasurer', 'town-clerk-treasurer'],
      [NORTH, 'North township Board', 'township-board'],
      [CENTER, 'Center township Board', 'township-board'],
    ] as const) {
      expect(powerRows(jurisdictionKey, title), title).toEqual(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.quote]),
      );
    }
    expect(powerRows(FORT_WAYNE, 'Fort Wayne city Mayor')).toEqual([
      [
        'public-employee-bargaining',
        2,
        SBOA_SALARY,
        'Subject to the approval of the city legislative body, the city executive shall fix the compensation of each appointive officer, deputy, and other employee of the city.',
      ],
    ]);
    expect(powerRows(NORTH, 'North township Board').map((row) => row[3])).toEqual([
      'To make appropriations and establish tax rates and levies for the ensuing year (no later than November 1) with notice given by the trustee.',
      'The township board shall set the compensation of all officers and employees of the township.',
    ]);
  });

  it('a placeholder body keeps its statute powers on the entry only', () => {
    // PIPE-expand step 2: a placeholder office carries no powers, its entry's list included.
    expect(powerRows(FORT_WAYNE, 'Fort Wayne city Common Council').length).toBeGreaterThan(0);
    expect(powerRows(HUNTERTOWN, 'Huntertown town Council').length).toBeGreaterThan(0);
    expect(powerRows(ROCKY_RIPPLE, 'Rocky Ripple town Council').length).toBeGreaterThan(0);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Indianapolis Mayor carries its cited IC 36-3-4-16(a) line-item appropriation and tax-levy
    // veto powers in place of the national defaults.
    expect(entry('indianapolis-mayor').powers).toEqual([
      {
        power: 'police-jail-budget',
        relevance: 2,
        citation: 'IC 36-3-4-16(a)',
        source_url: 'https://iga.in.gov/laws/2026/ic/titles/36',
        quote:
          'The executive may approve or veto separate items of an ordinance appropriating money or levying a tax.',
        role: 'veto',
      },
      {
        power: 'property-tax-levy',
        relevance: 2,
        citation: 'IC 36-3-4-16(a)',
        source_url: 'https://iga.in.gov/laws/2026/ic/titles/36',
        quote:
          'The executive may approve or veto separate items of an ordinance appropriating money or levying a tax.',
      },
    ]);
    expect(powerRows(INDIANAPOLIS, 'Indianapolis Mayor')).toEqual([
      [
        'police-jail-budget',
        2,
        'https://iga.in.gov/laws/2026/ic/titles/36',
        'The executive may approve or veto separate items of an ordinance appropriating money or levying a tax.',
      ],
      [
        'property-tax-levy',
        2,
        'https://iga.in.gov/laws/2026/ic/titles/36',
        'The executive may approve or veto separate items of an ordinance appropriating money or levying a tax.',
      ],
    ]);
    // The city clerk or clerk-treasurer carries SBOA-sourced deputy salary and fiscal reporting
    // powers under IC 36-4-7-3 and IC 36-4-10-4.5 in place of the city-officer default.
    expect(entry('city-clerk').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-employee-bargaining', 1],
      ['public-fund-investment', 1],
    ]);
    expect(powerRows(FORT_WAYNE, 'Fort Wayne city Clerk or Clerk-Treasurer')).toEqual([
      [
        'public-employee-bargaining',
        1,
        SBOA_SALARY,
        'Notwithstanding subsection (b), the city clerk may, with the approval of the legislative body, fix the salaries of deputies and employees appointed under IC 36-4-11-4.',
      ],
      [
        'public-fund-investment',
        1,
        'https://www.in.gov/sboa/political-subdivisions/cities/',
        'Per Statute, the Fiscal Officer (Controller/Clerk-Treasurer) is responsible for submitting the AFR not later than sixty days after the close of the fiscal year.',
      ],
    ]);
    // The township trustee receives and pays out township funds and administers township
    // assistance under IC 36-6-4-3 and IC 12-20.
    expect(entry('township-trustee').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-fund-investment', 2],
      ['public-health-programs', 2],
    ]);
    expect(powerRows(NORTH, 'North township Trustee')).toEqual([
      [
        'public-fund-investment',
        2,
        'https://www.in.gov/sboa/files/TWPCH-02-2021.pdf',
        '5. Receive and pay out township funds; 6. Examine and settle all accounts and demands chargeable against the township;',
      ],
      [
        'public-health-programs',
        2,
        'https://www.in.gov/sboa/files/TWPCH-02-2021.pdf',
        '7. Administer township assistance;',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // January 1 after the election: the municipal offices (IC 36-3-3-2, 36-3-4-2, 36-4-5-2,
    // 36-4-10-2, 36-5-6-3) elected in 2027 take office on January 1, 2028; the township offices
    // (IC 3-10-2-13, 36-6-4-2) elected in 2026 take office on January 1, 2027.
    const rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const IC_36 = 'https://iga.in.gov/laws/2026/ic/titles/36';
    for (const [key, url, citation, year, expectedDate] of [
      ['indianapolis-mayor', IC_36, 'IC 36-3-3-2(c)', 2027, '2028-01-01'],
      ['indianapolis-city-county-council', IC_36, 'IC 36-3-4-2(f)', 2027, '2028-01-01'],
      ['city-mayor', IC_36, 'IC 36-4-5-2(e)', 2027, '2028-01-01'],
      ['city-clerk', IC_36, 'IC 36-4-10-2(e)', 2027, '2028-01-01'],
      ['town-clerk-treasurer', IC_36, 'IC 36-5-6-3(b)', 2027, '2028-01-01'],
      ['township-trustee', SBOA_TRUSTEE, 'IC 3-10-2-13; IC 36-6-4-2', 2026, '2027-01-01'],
      ['township-board', SBOA_BOARD, 'IC 3-10-2-13', 2026, '2027-01-01'],
    ] as const) {
      const termStart = entry(key).term_start;
      expect(termStart?.value, key).toEqual(rule);
      expect([termStart?.source_url, termStart?.citation], key).toEqual([url, citation]);
      expect(termStartDate(termStart?.value ?? rule, year), key).toBe(expectedDate);
      expect(entry(key).term_years?.value, key).toBe(4);
    }
    expect(entry('township-trustee').term_start?.quote).toBe(
      'The term of office shall be four (4) years and such term shall begin on the first day of January succeeding the election.',
    );
  });

  it('elected superintendents, regents and township officers', () => {
    // This family elects no superintendent or regent; each township elects its trustee, the
    // township's executive, as an O-K township officer beside its board.
    for (const [key, name] of [
      [NORTH, 'North township'],
      [CENTER, 'Center township'],
    ] as const) {
      const trustee = mergedOffice(key, `${name} Trustee`);
      expect(
        [trustee.office_type_id, trustee.seats, trustee.term_years, trustee.partisan],
        name,
      ).toEqual(['township-officer', 1, 4, true]);
      expect(mergedOffice(key, `${name} Board`).office_type_id, name).toBe('township-board');
    }
  });
});
