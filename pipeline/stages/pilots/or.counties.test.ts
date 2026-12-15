// Oregon's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template, validated with the counties part composed alone on the federal
// holiday list, and expanded over the captured county units of Marion (41047, a board of
// commissioners), Harney (41025, a county court whose judge is on the nonpartisan ballot), Crook
// (41013, a county court whose judge's ballot is not known yet) and Multnomah (41051, a home-rule
// county whose charter sets its board) counties. Every expected value is written by hand from the
// fragment and the cited sections; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  OR_COUNTY_CHARTER,
  OR_COUNTY_COMMISSION,
  OR_COUNTY_CYCLE,
  OR_COUNTY_DA,
  OR_COUNTY_NONPARTISAN,
  OR_COUNTY_PARTISAN,
  orCountiesPart,
} from '@citizenrun/rules/states/or/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'counties');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const MARION = 'census:133199'; // population 352,867
const HARNEY = 'census:193955'; // population 7,402
const CROOK = 'census:187138'; // population 27,336
const MULTNOMAH = 'census:173621'; // population 795,897

/** The 36 county units of the stage 1 output (2026 listing), every one active. */
const OREGON_COUNTIES = [
  'Baker',
  'Benton',
  'Clackamas',
  'Clatsop',
  'Columbia',
  'Coos',
  'Crook',
  'Curry',
  'Deschutes',
  'Douglas',
  'Gilliam',
  'Grant',
  'Harney',
  'Hood River',
  'Jackson',
  'Jefferson',
  'Josephine',
  'Klamath',
  'Lake',
  'Lane',
  'Lincoln',
  'Linn',
  'Malheur',
  'Marion',
  'Morrow',
  'Multnomah',
  'Polk',
  'Sherman',
  'Tillamook',
  'Umatilla',
  'Union',
  'Wallowa',
  'Wasco',
  'Washington',
  'Wheeler',
  'Yamhill',
].map((name) => `${name} County`);

/** The nine counties with a home-rule charter (the Oregon Blue Book's "About Oregon counties"). */
const CHARTER_COUNTIES = [
  'Benton',
  'Clatsop',
  'Hood River',
  'Jackson',
  'Josephine',
  'Lane',
  'Multnomah',
  'Umatilla',
  'Washington',
].map((name) => `${name} County`);

const federal = (year: number) => ({ state: 'OR', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Oregon part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !orCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !orCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'OR', holidays: federal, parts: [orCountiesPart, stubs] });
}

let run: PilotRun;
let tmp: string;
let template: StateTemplate;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  tmp = await mkdtemp(join(tmpdir(), 'or-counties-'));
  const templatePath = join(tmp, 'or.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

/** The unit's offices as [title, office type, seats, placeholder, district], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The officers ORS 204.005(1)(a) to (d) elects in a county with no charter, and its DA. */
function officers(county: string, district: string): Row[] {
  return [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Clerk`, 'county-clerk', 1, false, district],
    [`${county} District Attorney`, 'district-attorney', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
    [`${county} Treasurer`, 'county-treasurer', 1, false, district],
  ];
}

function byTitle(rows: Row[]): Row[] {
  return rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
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

/** The pattern of the fragment's county office entry `key`. */
function patternOf(key: string): RegExp {
  const entry = template.government_types
    .filter((t) => t.kind === 'county')
    .flatMap((t) => t.offices)
    .find((o) => o.key === key);
  const pattern = entry?.applies_to?.name_pattern;
  if (pattern === undefined || pattern === null) {
    throw new Error(`no pattern on ${key}`);
  }
  return new RegExp(pattern, 'i');
}

describe('Oregon counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'OR' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const county = template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => [t.key, t.elected.value])).toEqual([['county', true]]);
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      ['board-of-commissioners', 'county-commission', OR_COUNTY_COMMISSION, OR_COUNTY_PARTISAN],
      ['board-of-commissioners-local', 'county-commission', OR_COUNTY_CHARTER, OR_COUNTY_CHARTER],
      ['county-court-commissioners', 'county-commission', OR_COUNTY_COMMISSION, OR_COUNTY_PARTISAN],
      ['county-judge', 'county-executive', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-judge-ballot-not-known', 'county-executive', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['sheriff', 'sheriff', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-clerk', 'county-clerk', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-assessor', 'county-assessor', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-treasurer', 'county-treasurer', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['district-attorney', 'district-attorney', OR_COUNTY_DA, OR_COUNTY_NONPARTISAN],
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...orCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...orCountiesPart.trackSets].sort(),
    );
    // ORS 204.116(1): each county's governing body fixes its officers' pay.
    expect(template.county_pay).toBe('local');
    expect(orCountiesPart.countyPay).toBeUndefined();
    expect(offices.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
    // ORS 249.002(7): commissioners are partisan; the officers and the district attorney are not.
    expect(offices.map((o) => o.partisan?.value ?? null)).toEqual([
      true,
      null,
      true,
      false,
      null,
      false,
      false,
      false,
      false,
      false,
    ]);
    const [board, local, court] = offices;
    expect([board?.body_size?.value, court?.body_size?.value]).toEqual([3, 2]);
    expect([board?.elected_in_part?.value, court?.elected_in_part?.value]).toEqual([true, true]);
    expect(local?.placeholder).toBe(true);
    expect(local?.seats.count).toBeNull();
    expect(template.county_sets).toEqual([]);
    expect(template.calendar_pages.filter((p) => p.scope === 'county').map((p) => p.url)).toEqual([
      'https://multco.us/departments/multnomah-county-elections-division',
      'https://www.washingtoncountyor.gov/elections',
      'https://www.clackamas.us/elections',
      'https://www.lanecounty.org/elections',
      'https://www.co.marion.or.us/CO/elections',
    ]);
  });

  it('every Oregon county gets one governing body and the charter counties no state-law officer', () => {
    // The family's share of the full-state check: each of the 36 county units matches exactly one
    // governing-body entry, so none is left without an office or the placeholder.
    const bodies = [
      'board-of-commissioners',
      'board-of-commissioners-local',
      'county-court-commissioners',
    ];
    const counts = new Map(bodies.map((key) => [key, 0]));
    for (const name of OREGON_COUNTIES) {
      const matched = bodies.filter((key) => patternOf(key).test(name));
      expect(matched, name).toHaveLength(1);
      const [key = ''] = matched;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect([...counts.entries()]).toEqual([
      ['board-of-commissioners', 19],
      ['board-of-commissioners-local', 10],
      ['county-court-commissioners', 7],
    ]);
    // A county court has a county judge, on one of the two judge entries.
    for (const name of OREGON_COUNTIES) {
      const judges = ['county-judge', 'county-judge-ballot-not-known'].filter((key) =>
        patternOf(key).test(name),
      );
      expect(judges.length, name).toBe(patternOf('county-court-commissioners').test(name) ? 1 : 0);
    }
    // The officers of ORS 204.005(1)(a) to (d) in the 27 counties without a charter.
    for (const key of ['sheriff', 'county-clerk', 'county-assessor', 'county-treasurer']) {
      const covered = OREGON_COUNTIES.filter((name) => patternOf(key).test(name));
      expect(covered, key).toHaveLength(27);
      expect(
        covered.some((name) => CHARTER_COUNTIES.includes(name)),
        key,
      ).toBe(false);
    }
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(MARION)).toEqual(
      byTitle([
        ...officers('Marion County', 'tiger:county:41047'),
        [
          'Marion County Board of Commissioners',
          'county-commission',
          3,
          false,
          'tiger:county:41047',
        ],
      ]),
    );
    expect(unitOffices(HARNEY)).toEqual(
      byTitle([
        ...officers('Harney County', 'tiger:county:41025'),
        ['Harney County Court, Commissioners', 'county-commission', 2, false, 'tiger:county:41025'],
        ['Harney County Judge', 'county-executive', 1, false, 'tiger:county:41025'],
      ]),
    );
    expect(unitOffices(CROOK)).toEqual(
      byTitle([
        ...officers('Crook County', 'tiger:county:41013'),
        ['Crook County Court, Commissioners', 'county-commission', 2, false, 'tiger:county:41013'],
        ['Crook County Judge', 'county-executive', 1, false, 'tiger:county:41013'],
      ]),
    );
    // The charter sets Multnomah County's board and officers: the board's placeholder, and the
    // district attorney ORS 8.610 elects in every county.
    expect(unitOffices(MULTNOMAH)).toEqual([
      [
        'Multnomah County Board of Commissioners',
        'county-commission',
        1,
        true,
        'tiger:county:41051',
      ],
      ['Multnomah County District Attorney', 'district-attorney', 1, false, 'tiger:county:41051'],
    ]);
  });

  it('commissioners are elected at each general election, with both parties’ primaries', () => {
    const elected: [string, string, string | null][] = [
      ['2026-05-19', 'primary', 'democratic'],
      ['2026-05-19', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-05-16', 'primary', 'democratic'],
      ['2028-05-16', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ];
    expect(electionDates(MARION, 'Marion County Board of Commissioners')).toEqual(elected);
    expect(electionDates(HARNEY, 'Harney County Court, Commissioners')).toEqual(elected);
    const board = officeByTitle(MARION, 'Marion County Board of Commissioners');
    expect([board.body_size, board.term_years, board.partisan]).toEqual([3, 4, true]);
  });

  it('district attorneys follow the abstracts’ cycles, decided at the primary by a majority', () => {
    // Marion and Crook: on the 2022 primary ballot; Harney and Multnomah: on the 2024 one.
    for (const [key, title] of [
      [MARION, 'Marion County District Attorney'],
      [CROOK, 'Crook County District Attorney'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([
        ['2026-05-19', 'primary', null],
        ['2026-11-03', 'general', null],
      ]);
    }
    for (const [key, title] of [
      [HARNEY, 'Harney County District Attorney'],
      [MULTNOMAH, 'Multnomah County District Attorney'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([
        ['2028-05-16', 'primary', null],
        ['2028-11-07', 'general', null],
      ]);
    }
  });

  it('an officer with no cited or derived cycle has no election yet', () => {
    // D-923: no statute read gives the year each county elects these officers.
    for (const title of [
      'Marion County Sheriff',
      'Marion County Clerk',
      'Marion County Assessor',
      'Marion County Treasurer',
      'Harney County Judge',
      'Crook County Judge',
    ]) {
      const key = title.startsWith('Marion') ? MARION : title.startsWith('Harney') ? HARNEY : CROOK;
      expect(electionDates(key, title), title).toEqual([]);
    }
    expect(electionDates(MULTNOMAH, 'Multnomah County Board of Commissioners')).toEqual([]);
  });

  it('county pay is left to the county', () => {
    const offices = [MARION, HARNEY, CROOK, MULTNOMAH].flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(6 + 7 + 7 + 2);
    expect(offices.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
});
