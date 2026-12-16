// New Mexico's counties fragment, alone (D-950, D-951): checked as a fragment, merged with the
// smallest sections of the fixture template, validated with the counties part composed alone on
// the federal holiday list, and expanded over the saved county units of Bernalillo (35001, a
// five-member board by district and the 2nd judicial district's attorney), Harding (35021, the
// least populous county, on the commission's placeholder entry), Los Alamos (35028, the
// incorporated county with its council) and Santa Fe (35049, five districts and the 1st judicial
// district's attorney on its county union with Rio Arriba and Los Alamos), and San Juan (35045, five
// districts, in its own folder). Every expected value is
// written by hand from the fragment, the saved units and the cited sections; only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nmRules } from '@citizenrun/rules/states/nm';
import {
  NM_COUNTY_COMMISSION,
  NM_COUNTY_DISTRICT_ATTORNEY,
  NM_COUNTY_PARTISAN,
  NM_COUNTY_ROW,
  nmCountiesPart,
} from '@citizenrun/rules/states/nm/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'counties.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'counties');
const SAN_JUAN_UNITS = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nm',
  'san-juan-county',
);
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BERNALILLO = 'census:208788'; // population 671,747
const HARDING = 'census:139308'; // population 635
const LOS_ALAMOS = 'census:170369'; // population 19,675
const SANTA_FE = 'census:170375'; // population 157,765
const SAN_JUAN = 'census:213102'; // San Juan County

const federal = (year: number) => ({ state: 'NM', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no New Mexico part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !nmCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !nmCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'NM', holidays: federal, parts: [nmCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let sanJuanRun: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(template);
  tmp = await mkdtemp(join(tmpdir(), 'nm-counties-'));
  const templatePath = join(tmp, 'nm.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
  sanJuanRun = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(SAN_JUAN_UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

/** The unit's offices as [title, office type, seats, placeholder, district], sorted. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}

function officeOf(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

/** Elections of the office as [date, kind, party]. */
function electionRows(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

const COUNTY_ENTRIES = () =>
  template.government_types.filter((t) => t.kind === 'county').flatMap((t) => t.offices);

describe('New Mexico counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'NM' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'NM',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = COUNTY_ENTRIES();
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [NM_COUNTY_COMMISSION, NM_COUNTY_DISTRICT_ATTORNEY, NM_COUNTY_ROW].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([NM_COUNTY_PARTISAN]);
    expect([...nmCountiesPart.schedules].sort()).toEqual(
      [NM_COUNTY_COMMISSION, NM_COUNTY_DISTRICT_ATTORNEY, NM_COUNTY_ROW].sort(),
    );
    // Art. X, § 1 (as amended November 5, 2024): the board of county commissioners sets the
    // salaries, so county pay is local and the part gives no countyPay.
    expect(template.county_pay).toBe('local');
    // Ten commission entries by district (San Juan County's among them), the placeholder, Los
    // Alamos's council, the four row offices and fourteen district attorneys' entries.
    expect(offices.length).toBe(30);
  });

  it('every entry is elected on the partisan ballot and every district attorney has no Wikidata item', () => {
    for (const entry of COUNTY_ENTRIES()) {
      expect(entry.partisan?.value, entry.key).toBe(true);
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    const das = COUNTY_ENTRIES().filter((o) => o.office_type === 'district-attorney');
    expect(das.map((o) => o.key)).toEqual([
      'district-attorney-1',
      'district-attorney-2',
      'district-attorney-3',
      'district-attorney-4',
      'district-attorney-5',
      'district-attorney-6',
      'district-attorney-7',
      'district-attorney-8',
      'district-attorney-9',
      'district-attorney-10',
      'district-attorney-11-1',
      'district-attorney-11-2',
      'district-attorney-12',
      'district-attorney-13',
    ]);
    // A district of several counties sits on its county union (34-6-1); one county's district on
    // that county.
    expect(das.filter((o) => o.district !== null).map((o) => o.district?.county_union)).toEqual([
      'nm-da-district-1',
      'nm-da-district-4',
      'nm-da-district-5',
      'nm-da-district-6',
      'nm-da-district-7',
      'nm-da-district-8',
      'nm-da-district-9',
      'nm-da-district-10',
      'nm-da-district-12',
      'nm-da-district-13',
    ]);
    expect(template.county_sets.find((s) => s.id === 'nm-da-district-7')?.counties).toEqual([
      '35053',
      '35057',
      '35051',
      '35003',
    ]);
  });

  it('county commissioners sit by district', () => {
    // Bernalillo County: five members (4-38-2(A); its fifth district on the 2026 proclamation),
    // one elected from each district by its voters (4-38-3(A)).
    const commission = officesOf(run, BERNALILLO).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(commission).toHaveLength(5);
    expect(commission.every((o) => o.seats === 1 && !o.placeholder)).toBe(true);
    expect(commission.map((o) => o.district_key).sort()).toEqual(
      [1, 2, 3, 4, 5].map((n) => `parent_fallback:census:208788:district-${String(n)}`),
    );
    // A by-district board carries no stagger group, and no source read gives each district's
    // year: no election is written (D-923).
    expect(commission.flatMap((o) => electionRows(o.slug))).toEqual([]);
  });

  it("San Juan County's commission sits by its five districts", () => {
    // Five members (4-38-2(A); the county's page names "Member District V"), one elected from each
    // district (4-38-3(A)); no placeholder beside the districts.
    const commission = officesOf(sanJuanRun, SAN_JUAN).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(
      commission.map((o) => [
        o.title,
        o.seats,
        o.placeholder,
        o.body_size,
        o.term_years,
        o.partisan,
      ]),
    ).toEqual(
      [1, 2, 3, 4, 5].map(() => [
        'San Juan County Board of County Commissioners',
        1,
        false,
        5,
        4,
        true,
      ]),
    );
    expect(commission.map((o) => o.district_key).sort()).toEqual(
      [1, 2, 3, 4, 5].map((n) => `parent_fallback:census:213102:district-${String(n)}`),
    );
    // As Bernalillo's: no source read gives each district's year, so no election (D-923).
    expect(
      commission.flatMap((o) => electionsOf(sanJuanRun, o.slug).map((e) => e.election_date)),
    ).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(HARDING)).toEqual([
      ['Harding County Assessor', 'county-assessor', 1, false, 'tiger:county:35021'],
      [
        'Harding County Board of County Commissioners',
        'county-commission',
        1,
        true,
        'tiger:county:35021',
      ],
      ['Harding County Clerk', 'county-clerk', 1, false, 'tiger:county:35021'],
      ['Harding County Sheriff', 'sheriff', 1, false, 'tiger:county:35021'],
      ['Harding County Treasurer', 'county-treasurer', 1, false, 'tiger:county:35021'],
    ]);
    expect(unitOffices(LOS_ALAMOS)).toEqual([
      ['Los Alamos County Assessor', 'county-assessor', 1, false, 'tiger:county:35028'],
      ['Los Alamos County Clerk', 'county-clerk', 1, false, 'tiger:county:35028'],
      ['Los Alamos County Council', 'county-commission', 7, false, 'tiger:county:35028'],
      ['Los Alamos County Sheriff', 'sheriff', 1, false, 'tiger:county:35028'],
    ]);
    const santaFe = unitOffices(SANTA_FE).filter((r) => r[1] !== 'county-commission');
    expect(santaFe).toEqual([
      [
        'District Attorney, 1st Judicial District',
        'district-attorney',
        1,
        false,
        'county_union:NM:nm-da-district-1',
      ],
      ['Santa Fe County Assessor', 'county-assessor', 1, false, 'tiger:county:35049'],
      ['Santa Fe County Clerk', 'county-clerk', 1, false, 'tiger:county:35049'],
      ['Santa Fe County Sheriff', 'sheriff', 1, false, 'tiger:county:35049'],
      ['Santa Fe County Treasurer', 'county-treasurer', 1, false, 'tiger:county:35049'],
    ]);
    const bernalillo = unitOffices(BERNALILLO).filter((r) => r[1] !== 'county-commission');
    expect(bernalillo).toEqual([
      ['Bernalillo County Assessor', 'county-assessor', 1, false, 'tiger:county:35001'],
      ['Bernalillo County Clerk', 'county-clerk', 1, false, 'tiger:county:35001'],
      ['Bernalillo County Sheriff', 'sheriff', 1, false, 'tiger:county:35001'],
      ['Bernalillo County Treasurer', 'county-treasurer', 1, false, 'tiger:county:35001'],
      [
        'District Attorney, 2nd Judicial District',
        'district-attorney',
        1,
        false,
        'tiger:county:35001',
      ],
    ]);
    expect(unitOffices(SANTA_FE).filter((r) => r[1] === 'county-commission')).toHaveLength(5);
  });

  it('district attorneys sit on their county union', () => {
    // The 1st judicial district: Santa Fe, Rio Arriba and Los Alamos counties (34-6-1(A)); its
    // office is Santa Fe County's (the first county the section names), with no Wikidata item.
    const da = officeOf(SANTA_FE, 'District Attorney, 1st Judicial District');
    expect(da.district_key).toBe('county_union:NM:nm-da-district-1');
    expect(officesOf(run, LOS_ALAMOS).some((o) => o.office_type_id === 'district-attorney')).toBe(
      false,
    );
    // Elected in 2024 and every four years: the 2028 primaries and general in the window.
    expect(electionRows(da.slug)).toEqual([
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // Harding County: no source read gives its board's size (three or five, 4-38-2(A)) or whether
    // its members are elected by district (4-38-3(B)): the placeholder entry's office.
    const harding = officeOf(HARDING, 'Harding County Board of County Commissioners');
    expect([harding.placeholder, harding.seats]).toEqual([true, 1]);
    // Part of every board is elected at each general election (4-38-6(B); art. X, § 2(C)).
    expect(electionRows(harding.slug)).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(
      officesOf(run, HARDING).filter((o) => o.office_type_id === 'county-commission'),
    ).toHaveLength(1);
    // Units with their own entry for the body get no placeholder office.
    for (const key of [BERNALILLO, SANTA_FE, LOS_ALAMOS]) {
      expect(officesOf(run, key).filter((o) => o.placeholder)).toEqual([]);
    }
  });

  it('row offices follow the cycle of the 2026 proclamation', () => {
    const elected2026 = [
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ];
    const elected2028 = [
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ];
    expect(electionRows(officeOf(BERNALILLO, 'Bernalillo County Sheriff').slug)).toEqual(
      elected2026,
    );
    expect(electionRows(officeOf(BERNALILLO, 'Bernalillo County Assessor').slug)).toEqual(
      elected2026,
    );
    expect(electionRows(officeOf(BERNALILLO, 'Bernalillo County Clerk').slug)).toEqual(elected2028);
    expect(electionRows(officeOf(HARDING, 'Harding County Treasurer').slug)).toEqual(elected2028);
    expect(electionRows(officeOf(LOS_ALAMOS, 'Los Alamos County Sheriff').slug)).toEqual(
      elected2026,
    );
  });

  it('the Los Alamos County Council elects four and three members in turn', () => {
    const council = officeOf(LOS_ALAMOS, 'Los Alamos County Council');
    // Group A (four seats) from 2026, group B (three) from 2024, each every four years: an
    // election in each even year of the window.
    expect(electionRows(council.slug)).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('elections follow the schedules', () => {
    // The 2026 general: the independent and write-in declarations on the twenty-third day after
    // the June 2 primary (1-8-52(A), 1-8-66(A)).
    const sheriff = officeOf(BERNALILLO, 'Bernalillo County Sheriff');
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(general).toBeDefined();
    if (general === undefined) {
      return;
    }
    expect(tracksOf(run, general.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-06-25'],
      ['write_in', '2026-06-25'],
    ]);
    for (const key of [BERNALILLO, HARDING, LOS_ALAMOS, SANTA_FE]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(
            election.election_date >= '2025-11-02' && election.election_date <= '2029-12-06',
            office.title,
          ).toBe(true);
        }
      }
    }
  });
});

// The statute pass (D-942): powers and term starts of the county offices, read on the merged
// template (data/templates/nm/) and expanded with the composed New Mexico module over the same
// saved units. Every expected value is written by hand from the fragment and the cited sections.
describe('New Mexico statute pass, county', () => {
  const NMSA = (item: number) =>
    `https://nmonesource.com/nmos/nmsa-unanno/en/${String(item)}/1/document.do`;
  const CONSTITUTION =
    'https://www.sos.nm.gov/wp-content/uploads/2025/01/NM_Constitution_-2025-for-SOS.pdf';
  /** N.M. Const. art. XX, § 3(A): the first day of January next after the officer's election. */
  const JANUARY_FIRST = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
  /** The board of county commissioners' powers, in the order the entries list them. */
  const COMMISSION_POWERS: [string, number, string, string][] = [
    ['zoning-land-use', 3, NMSA(18504), 'NMSA 1978, § 3-21-2(A)'],
    ['building-energy-codes', 2, NMSA(18504), 'NMSA 1978, § 3-21-13(A)'],
    ['tax-abatements', 3, NMSA(18447), 'NMSA 1978, § 5-10-9(A)'],
    ['police-jail-budget', 2, NMSA(18533), 'NMSA 1978, § 33-3-1(A)'],
    ['public-health-programs', 2, NMSA(18527), 'NMSA 1978, § 27-5-6(A)'],
    ['local-transport-funding', 2, NMSA(18570), 'NMSA 1978, § 67-4-3'],
    ['property-tax-levy', 2, NMSA(18505), 'NMSA 1978, § 4-38-17'],
    ['public-employee-bargaining', 2, NMSA(18505), 'NMSA 1978, § 4-38-19(A)'],
    ['public-fund-investment', 2, NMSA(18506), 'NMSA 1978, § 6-10-8'],
    ['election-administration', 2, NMSA(18502), 'NMSA 1978, § 1-3-7(B)'],
  ];
  const COMMISSION_KEYS = [
    'county-commission-bernalillo',
    'county-commission-chaves',
    'county-commission-dona-ana',
    'county-commission-eddy',
    'county-commission-lincoln',
    'county-commission-roosevelt',
    'county-commission-san-juan',
    'county-commission-sandoval',
    'county-commission-santa-fe',
    'county-commission-taos',
    'county-commission',
  ];
  const DISTRICT_ATTORNEY_KEYS = [
    ...Array.from({ length: 10 }, (_, i) => `district-attorney-${String(i + 1)}`),
    'district-attorney-11-1',
    'district-attorney-11-2',
    'district-attorney-12',
    'district-attorney-13',
  ];
  const TEMPLATE_FOLDER = join(repoRoot(), 'data', 'templates', 'nm');

  let merged: StateTemplate;
  let statuteRun: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE_FOLDER);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NM',
      officeTypeIds,
      powerIds,
      rules: nmRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
    }
    merged = result.template;
    statuteRun = await runPilotExpansion({
      templatePath: TEMPLATE_FOLDER,
      rules: nmRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string) {
    const found = merged.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return only;
  }

  const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
    String(a[0]).localeCompare(String(b[0]));

  /** The office of the unit with this title (the first, for a board elected by district). */
  function statuteOffice(unit: string, title: string) {
    const found = officesOf(statuteRun, unit).find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The power rows the expansion wrote for one office, as `[power, relevance, quote, source]`. */
  function rowsOfOffice(slug: string) {
    return statuteRun.expand.officePowers
      .filter((p) => p.office_key === slug)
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
    for (const key of COMMISSION_KEYS) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(COMMISSION_POWERS);
    }
    // Each commissioner of Bernalillo's and Santa Fe's five districts carries its entry's rows.
    for (const [unit, key] of [
      [BERNALILLO, 'county-commission-bernalillo'],
      [SANTA_FE, 'county-commission-santa-fe'],
    ] as const) {
      const commissioners = officesOf(statuteRun, unit).filter(
        (o) => o.office_type_id === 'county-commission',
      );
      expect(commissioners, key).toHaveLength(5);
      for (const office of commissioners) {
        expect(rowsOfOffice(office.slug), office.district_key).toEqual(entryRows(key));
      }
    }
    // One office of each other core type of the family.
    const single: [string, string, string, string, number, string][] = [
      [HARDING, 'Harding County Sheriff', 'sheriff', 'jail-and-patrol', 3, NMSA(18505)],
      [
        HARDING,
        'Harding County Treasurer',
        'county-treasurer',
        'public-fund-investment',
        2,
        NMSA(18506),
      ],
      [
        HARDING,
        'Harding County Assessor',
        'county-assessor',
        'property-assessment',
        3,
        NMSA(18507),
      ],
      [
        SANTA_FE,
        'District Attorney, 1st Judicial District',
        'district-attorney-1',
        'charging-decisions',
        3,
        NMSA(18536),
      ],
      [
        BERNALILLO,
        'District Attorney, 2nd Judicial District',
        'district-attorney-2',
        'charging-decisions',
        3,
        NMSA(18536),
      ],
    ];
    for (const [unit, title, key, power, relevance, source] of single) {
      const rows = rowsOfOffice(statuteOffice(unit, title).slug);
      expect(
        rows.map(([id, rel, , url]) => [id, rel, url]),
        title,
      ).toEqual([[power, relevance, source]]);
      expect(rows, title).toEqual(entryRows(key));
    }
    // The clerk prepares the ballots with the Secretary of State's help (1-10-2) and appoints the
    // election boards alone (1-2-6(A)).
    const clerk = rowsOfOffice(statuteOffice(HARDING, 'Harding County Clerk').slug);
    expect(clerk.map(([id, rel, , url]) => [id, rel, url])).toEqual([
      ['election-administration', 2, NMSA(18502)],
      ['poll-worker-appointments', 3, NMSA(18502)],
    ]);
    expect(clerk).toEqual(entryRows('county-clerk'));
    // The district attorney's row quotes 36-1-18(A)(1) itself, and every district carries it.
    const attorney = rowsOfOffice(
      statuteOffice(SANTA_FE, 'District Attorney, 1st Judicial District').slug,
    );
    expect(attorney[0]?.[2]).toBe(
      'Each district attorney shall: (1) prosecute and defend for the state in all courts of record of the counties of his district all cases, criminal and civil, in which the state or any county in his district may be a party or may be interested;',
    );
    for (const key of DISTRICT_ATTORNEY_KEYS) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual([['charging-decisions', 3, 'NMSA 1978, § 36-1-18(A)(1)']]);
    }
    // A quote that names a body sharing the power is never relevance 3: the jails are the
    // sheriff's or an administrator's the board hires (33-3-1(A)).
    expect(
      mergedEntry('county-commission').powers.find((p) => p.power === 'police-jail-budget')?.quote,
    ).toBe(
      'The common jails shall be under the control of the respective sheriffs, independent contractors or jail administrators hired by the board of county commissioners or other local public body or combination thereof, and the same shall be used as prisons in the respective counties.',
    );
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Los Alamos County Council's powers are its charter's, which is not on the county's own
    // host: the entry lists none, so the type's national defaults apply, at low with no quote.
    expect(mergedEntry('los-alamos-county-council').powers).toEqual([]);
    const council = statuteOffice(LOS_ALAMOS, 'Los Alamos County Council');
    expect(
      statuteRun.expand.officePowers
        .filter((p) => p.office_key === council.slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence])
        .sort(byPower),
    ).toEqual(
      [...(defaults.get('county-commission') ?? [])]
        .map(([power, relevance]) => [power, relevance, null, null, 'low'])
        .sort(byPower),
    );
    // A board's default no section read grants (a local minimum wage) is not carried, and every
    // row it keeps has its quote.
    const bernalillo = officesOf(statuteRun, BERNALILLO).find(
      (o) => o.office_type_id === 'county-commission',
    );
    const board = rowsOfOffice(bernalillo?.slug ?? '');
    expect(board).toHaveLength(10);
    expect(board.map(([id]) => id)).not.toContain('local-wage-labor-standards');
    expect(board.every(([, , quote]) => quote !== null)).toBe(true);
    // The clerk's list replaces the type's two defaults: election-rules-enforcement is the
    // Secretary of State's (1-2-1), so it is not carried.
    const clerk = rowsOfOffice(statuteOffice(SANTA_FE, 'Santa Fe County Clerk').slug);
    expect(clerk.map(([id]) => id)).toEqual([
      'election-administration',
      'poll-worker-appointments',
    ]);
    // A placeholder office carries no powers, whatever its entry lists (PIPE-expand).
    expect(mergedEntry('county-commission').powers).toHaveLength(10);
    const placeholder = officesOf(statuteRun, HARDING).filter((o) => o.placeholder);
    expect(placeholder).toHaveLength(1);
    expect(rowsOfOffice(placeholder[0]?.slug ?? '')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // N.M. Const. art. XX, § 3(A): every county or district officer's term begins on the first day
    // of January next after the election; the district attorneys are district officers. Every
    // entry of this fragment carries it (the courts family's county entries are its own).
    const keys = COUNTY_ENTRIES().map((o) => o.key);
    expect(keys).toHaveLength(30);
    for (const key of keys) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        JANUARY_FIRST,
        'N.M. Const. art. XX, § 3(A)',
        CONSTITUTION,
      ]);
    }
    // The 2026 general elects Bernalillo's sheriff; the term begins on 1 January 2027.
    const sheriff = mergedEntry('sheriff').term_start;
    expect(sheriff === null ? null : termStartDate(sheriff.value, 2026)).toBe('2027-01-01');
    expect(
      electionsOf(statuteRun, statuteOffice(BERNALILLO, 'Bernalillo County Sheriff').slug).find(
        (e) => e.kind === 'general',
      )?.election_date,
    ).toBe('2026-11-03');
    // The district attorneys elected in 2028 take office on 1 January 2029.
    const attorney = mergedEntry('district-attorney-1').term_start;
    expect(attorney === null ? null : termStartDate(attorney.value, 2028)).toBe('2029-01-01');
  });
});
