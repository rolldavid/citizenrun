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
import {
  NM_COUNTY_COMMISSION,
  NM_COUNTY_DISTRICT_ATTORNEY,
  NM_COUNTY_PARTISAN,
  NM_COUNTY_ROW,
  nmCountiesPart,
} from '@citizenrun/rules/states/nm/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
