// Maryland's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Montgomery County (24031, charter: an executive and a council of four at-large and
// seven district seats), Harford County (24025, charter: an executive, a council president at large
// and six lettered districts), Calvert County (24009, commissioners: two at large and three by
// district, and an elected treasurer) and Baltimore city (24510, the city whose four constitutional
// offices this family writes on the municipal family's city type), with the counties part composed
// alone on the federal holiday list. Every expected value is written by hand from the fragment, the
// cited sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import {
  MD_COUNTY_CECIL_PRESIDENTIAL,
  MD_COUNTY_GUBERNATORIAL,
  MD_COUNTY_PARTISAN,
  mdCountiesPart,
} from '@citizenrun/rules/states/md/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md', 'counties');
/** The municipal family writes the full city type; its key in the merged template. */
const STUB_KINDS = { municipality: 'city' } as const;

const MONTGOMERY = 'census:190427'; // population 1,082,273
const HARFORD = 'census:166365'; // population 265,514
const CALVERT = 'census:105976'; // population 94,913
const BALTIMORE_CITY = 'census:208246'; // population 568,271
const UNITS = [MONTGOMERY, HARFORD, CALVERT, BALTIMORE_CITY] as const;

const federal = (year: number) => ({ state: 'MD', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Maryland part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const own = new Set(['county', 'municipality']);
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => !own.has(t.key)).flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !mdCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !mdCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MD', holidays: federal, parts: [mdCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, { stubKinds: STUB_KINDS });
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'md-counties-'));
  const templatePath = join(tmp, 'md.yaml');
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

type Row = [string, string, number, string];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function sorted(rows: readonly Row[]): Row[] {
  return [...rows].sort(byTitle);
}

/** The unit's offices of this family as [title, office type, seats, district key], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .filter((o) => !o.placeholder)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.district_key])
    .sort(byTitle);
}

/** The four constitutional offices of a county, on the county's own district. */
function rowOffices(county: string, district: string): Row[] {
  return [
    [`Clerk of the Circuit Court for ${county}`, 'county-row-other', 1, district],
    [`Register of Wills for ${county}`, 'county-row-other', 1, district],
    [`Sheriff of ${county}`, 'sheriff', 1, district],
    [`State's Attorney for ${county}`, 'district-attorney', 1, district],
  ];
}

function districts(prefix: string, unit: string, labels: readonly string[]): Row[] {
  return labels.map((label): Row => [
    `${prefix}, District ${label}`,
    'county-commission',
    1,
    `parent_fallback:${unit}:district-${label.toLowerCase()}`,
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

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds one gubernatorial election (Md. Const. art. XVII, § 2: 1926 and every fourth year): the
// primary on the fourth Tuesday in June (Election Law § 8-201(a)(2)(i)), June 23, 2026, and the
// general on Tuesday, November 3, 2026.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-06-23', 'primary', 'democratic'],
  ['2026-06-23', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

describe('Maryland counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MD' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, { stubKinds: STUB_KINDS });
    const result = validateTemplateText(whole.text, {
      state: 'MD',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, { stubKinds: STUB_KINDS });
    const county = whole.template.government_types.find((t) => t.key === 'county');
    const city = whole.template.government_types.find((t) => t.key === 'municipality');
    const offices = [...(county?.offices ?? [])];
    // The municipal family's stub has no offices; the four Baltimore City offices are appended.
    const cityOffices = (city?.offices ?? []).filter((o) => o.key.startsWith('baltimore-city-'));
    expect(cityOffices.map((o) => [o.key, o.office_type])).toEqual([
      ['baltimore-city-sheriff', 'sheriff'],
      ['baltimore-city-states-attorney', 'district-attorney'],
      ['baltimore-city-clerk-of-circuit-court', 'county-row-other'],
      ['baltimore-city-register-of-wills', 'county-row-other'],
    ]);
    const all = [...offices, ...cityOffices];
    expect(offices).toHaveLength(51);
    expect([...new Set(all.map((o) => o.schedule))].sort()).toEqual([
      MD_COUNTY_CECIL_PRESIDENTIAL,
      MD_COUNTY_GUBERNATORIAL,
    ]);
    expect([...new Set(all.map((o) => o.track_set))]).toEqual([MD_COUNTY_PARTISAN]);
    expect([...mdCountiesPart.schedules].sort()).toEqual([
      MD_COUNTY_CECIL_PRESIDENTIAL,
      MD_COUNTY_GUBERNATORIAL,
    ]);
    expect(mdCountiesPart.trackSets).toEqual([MD_COUNTY_PARTISAN]);
    // The presidential cycle: Cecil County's executive and its council districts 1 and 5.
    expect(
      all.filter((o) => o.schedule === MD_COUNTY_CECIL_PRESIDENTIAL).map((o) => o.key),
    ).toEqual(['cecil-council-district-1', 'cecil-council-district-5', 'cecil-county-executive']);
    // Courts and Judicial Proceedings §§ 2-314 to 2-337 set the sheriffs' pay (D-317: mixed).
    expect(whole.template.county_pay).toBe('mixed');
    expect(all.filter((o) => o.pay !== null && 'rule' in o.pay).map((o) => o.key)).toEqual([
      'county-sheriff',
      'baltimore-city-sheriff',
    ]);
    // Every body's size is stated, so no placeholder entry; no county-set office in this family.
    expect(all.filter((o) => o.placeholder === true)).toEqual([]);
    expect(whole.template.county_sets).toEqual([]);
    // Every county-set or statewide field is null on a county entry.
    expect(all.every((o) => o.district === null && o.wikidata_position === null)).toBe(true);
  });

  it('a charter county takes its executive and council', () => {
    const own = 'tiger:county:24031';
    expect(unitOffices(MONTGOMERY)).toEqual(
      sorted([
        ['Montgomery County Council, At Large', 'county-commission', 4, own],
        ...districts('Montgomery County Council', MONTGOMERY, ['1', '2', '3', '4', '5', '6', '7']),
        ['Montgomery County Executive', 'county-executive', 1, own],
        ...rowOffices('Montgomery County', own),
      ]),
    );
    const atLarge = officeByTitle(MONTGOMERY, 'Montgomery County Council, At Large');
    expect([atLarge.body_size, atLarge.term_years, atLarge.partisan]).toEqual([11, 4, true]);
  });

  it('a charter council with lettered districts and a president at large', () => {
    const own = 'tiger:county:24025';
    expect(unitOffices(HARFORD)).toEqual(
      sorted([
        ['President of the Harford County Council', 'county-commission', 1, own],
        ...districts('Harford County Council', HARFORD, ['A', 'B', 'C', 'D', 'E', 'F']),
        ['Harford County Executive', 'county-executive', 1, own],
        ...rowOffices('Harford County', own),
      ]),
    );
  });

  it('a commission county takes its commissioners and its treasurer', () => {
    const own = 'tiger:county:24009';
    expect(unitOffices(CALVERT)).toEqual(
      sorted([
        ['Calvert County Board of County Commissioners, At Large', 'county-commission', 2, own],
        ...districts('Calvert County Board of County Commissioners', CALVERT, ['1', '2', '3']),
        ['Calvert County Treasurer', 'county-treasurer', 1, own],
        ...rowOffices('Calvert County', own),
      ]),
    );
  });

  it('Baltimore City takes its four constitutional offices on the city type', () => {
    expect(unitOffices(BALTIMORE_CITY)).toEqual(
      rowOffices('Baltimore City', 'tiger:place:2404000').sort(byTitle),
    );
  });

  it('elections follow the schedules', () => {
    for (const [key, title] of [
      [MONTGOMERY, 'Montgomery County Executive'],
      [MONTGOMERY, 'Montgomery County Council, District 3'],
      [HARFORD, 'Harford County Council, District C'],
      [CALVERT, 'Calvert County Treasurer'],
      [CALVERT, 'Sheriff of Calvert County'],
      [BALTIMORE_CITY, "State's Attorney for Baltimore City"],
    ] as const) {
      expect(electionDates(key, title), title).toEqual(ELECTED_2026);
    }
    for (const key of UNITS) {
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

  it('the filing tracks follow the cited sections', () => {
    const sheriff = officeByTitle(MONTGOMERY, 'Sheriff of Montgomery County');
    const elections = electionsOf(run, sheriff.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2026-02-24', '21:00', 2500]]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      // Election Law § 5-703(d)(1) and (f)(1): 5 p.m. on the first Monday in August.
      ['independent', '2026-08-03', '17:00'],
      // § 5-303(c)(2): 5 p.m. on the seventh day before early voting begins on October 22.
      ['write_in', '2026-10-15', '17:00'],
    ]);
  });

  it('county pay follows the sheriffs sections', () => {
    // None of the three captured counties' sections states an amount for 2026, and Baltimore City's
    // states only a floor, so no sheriff here has a computed salary.
    for (const key of UNITS) {
      for (const office of officesOf(run, key)) {
        expect(office.pay_annual_cents, office.title).toBeNull();
      }
    }
  });
});

const STATUTE = 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=';
const section = (article: string, n: string) =>
  `${STATUTE}${article}&section=${n}&enactments=false`;
type PowerRow = [string, number, string];

/** The county governing body's rows, with the zoning row its form of government takes. */
function commissionPowers(zoning: string): PowerRow[] {
  return [
    ['zoning-land-use', 3, zoning],
    ['building-energy-codes', 2, section('gps', '12-504')],
    ['police-jail-budget', 2, section('gcs', '11-102')],
    ['public-health-programs', 2, section('ghg', '3-201')],
    ['property-tax-levy', 3, section('gtp', '6-302')],
    ['school-governance', 1, section('ged', '5-102')],
    ['public-fund-investment', 2, section('glg', '17-101')],
  ];
}

// Montgomery's council is the regional district's district council (Land Use § 22-104); Harford is
// a charter county (Local Government § 10-324); Calvert's commissioners zone under Land Use Title 4.
const REGIONAL_POWERS = commissionPowers(section('glu', '22-104'));
const CHARTER_POWERS = commissionPowers(section('glg', '10-324'));
const COMMISSION_POWERS = commissionPowers(section('glu', '4-201'));
const EXECUTIVE_POWERS: readonly PowerRow[] = [['school-governance', 1, section('ged', '5-102')]];
const ATTORNEY_POWERS: readonly PowerRow[] = [['charging-decisions', 3, section('gcp', '15-102')]];

describe('Maryland statute pass, county', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'md');
  let mergedTemplate: StateTemplate;
  let merged: PilotRun;

  beforeAll(async () => {
    mergedTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/md'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = mergedTemplate.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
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

  /** The merged template's entry behind one office of the run. */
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
      [MONTGOMERY, 'Montgomery County Council, At Large', REGIONAL_POWERS],
      [MONTGOMERY, 'Montgomery County Council, District 1', REGIONAL_POWERS],
      [HARFORD, 'President of the Harford County Council', CHARTER_POWERS],
      [HARFORD, 'Harford County Council, District A', CHARTER_POWERS],
      [CALVERT, 'Calvert County Board of County Commissioners, At Large', COMMISSION_POWERS],
      [CALVERT, 'Calvert County Board of County Commissioners, District 2', COMMISSION_POWERS],
      [MONTGOMERY, 'Montgomery County Executive', EXECUTIVE_POWERS],
      [HARFORD, 'Harford County Executive', EXECUTIVE_POWERS],
      [CALVERT, "State's Attorney for Calvert County", ATTORNEY_POWERS],
      [BALTIMORE_CITY, "State's Attorney for Baltimore City", ATTORNEY_POWERS],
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
    expect(powerRows(CALVERT, "State's Attorney for Calvert County").map((r) => r.quote)).toEqual([
      'Subject to Title 14 of this article, a State’s Attorney shall, in the county served by the State’s Attorney, prosecute and defend on the part of the State all cases in which the State may be interested.',
    ]);
    expect(
      powerRows(CALVERT, 'Calvert County Board of County Commissioners, At Large').find(
        (r) => r.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe(
      'the Mayor and City Council of Baltimore City or the governing body of each county annually shall set the tax rate for the next taxable year on all assessments of property subject to that county’s property tax.',
    );
    // Every county governing body and executive of the fragment carries the statute rows.
    const county = mergedTemplate.government_types.find((t) => t.key === 'county');
    const bodies = (county?.offices ?? []).filter((o) => o.office_type === 'county-commission');
    expect(bodies).toHaveLength(35);
    expect(bodies.every((o) => o.powers.length === 7)).toBe(true);
    const executives = (county?.offices ?? []).filter((o) => o.office_type === 'county-executive');
    expect(executives).toHaveLength(9);
    expect(executives.map((o) => o.powers.map((p) => p.citation))).toEqual(
      executives.map(() => ['Md. Code, Education § 5-102(c)(2)(i)']),
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // A governing body's default that no section read grants it is not carried, and the board of
    // health's programs sit below their default because the State funds them.
    const council = powerRows(MONTGOMERY, 'Montgomery County Council, At Large');
    for (const dropped of [
      'tax-abatements',
      'local-wage-labor-standards',
      'local-transport-funding',
      'public-employee-bargaining',
    ]) {
      expect(defaults.get('county-commission')?.has(dropped), dropped).toBe(true);
      expect(
        council.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    expect(defaults.get('county-commission')?.get('public-health-programs')).toBe(3);
    expect(council.find((r) => r.power_id === 'public-health-programs')?.relevance).toBe(2);
    expect(council.every((r) => r.quote !== null)).toBe(true);
    // The treasurer and the sheriff carry their statutory powers with quotes.
    for (const [title, powerId, relevance] of [
      ['Calvert County Treasurer', 'public-fund-investment', 2],
      ['Sheriff of Calvert County', 'jail-and-patrol', 3],
    ] as const) {
      expect(
        entryOf(CALVERT, title).powers.map((p) => [p.power, p.relevance]),
        title,
      ).toEqual([[powerId, relevance]]);
      const rows = powerRows(CALVERT, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance]),
        title,
      ).toEqual([[powerId, relevance]]);
      expect(
        rows.every((r) => r.quote !== null && r.source_url !== null),
        title,
      ).toBe(true);
    }
    // The clerk is a county row office with no national default, carrying its statutory transfer-tax
    // collection power under Tax-Property § 13-208.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      powerRows(CALVERT, 'Clerk of the Circuit Court for Calvert County').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([['public-fund-investment', 1, section('gtp', '13-208')]]);
  });

  it('terms start as the law says', () => {
    // Md. Const. art. V, § 7: four years from the first Monday in January after the election.
    for (const key of ['county-states-attorney', 'baltimore-city-states-attorney']) {
      const start = mergedEntry(key).term_start;
      if (start === null) {
        throw new Error(`${key} has no term start`);
      }
      expect(start.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(start.citation, key).toBe('Md. Const. art. V, § 7');
      expect(start.source_url, key).toBe(section('c5', '7'));
      expect(termStartDate(start.value, 2026), key).toBe('2027-01-04');
    }
    // Md. Const. art. XVII, sec. 4: constitutional county row officers qualify within the
    // post-election window through December 31; charter councils and executives stay unset here.
    const mdWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 8 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    };
    for (const key of [
      'county-sheriff',
      'county-clerk-of-circuit-court',
      'county-register-of-wills',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(mdWindow);
    }
    for (const key of [
      'montgomery-council-at-large',
      'harford-council',
      'calvert-commissioners-at-large',
      'montgomery-county-executive',
      'calvert-county-treasurer',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });

  it("records Prince George's County Question B expiration on at-large council seats", () => {
    const atLarge = mergedEntry('prince-georges-council-at-large');
    expect(atLarge.terms_expire_on?.value).toBe('2030-12-02');
    expect(atLarge.terms_expire_on?.citation).toContain("Prince George's County Question B");
    expect(atLarge.terms_expire_on?.quote).toContain('effective December 2030');
  });
});
