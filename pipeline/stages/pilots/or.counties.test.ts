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
import { orRules } from '@citizenrun/rules/states/or';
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
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
      ['board-of-commissioners', 'county-commission', OR_COUNTY_COMMISSION, OR_COUNTY_CHARTER],
      [
        'marion-county-board-of-commissioners',
        'county-commission',
        OR_COUNTY_COMMISSION,
        OR_COUNTY_PARTISAN,
      ],
      [
        'columbia-yamhill-board-of-commissioners',
        'county-commission',
        OR_COUNTY_CYCLE,
        OR_COUNTY_NONPARTISAN,
      ],
      [
        'deschutes-county-board-of-commissioners',
        'county-commission',
        OR_COUNTY_CYCLE,
        OR_COUNTY_NONPARTISAN,
      ],
      [
        'union-county-board-of-commissioners',
        'county-commission',
        OR_COUNTY_CYCLE,
        OR_COUNTY_NONPARTISAN,
      ],
      ['multnomah-county-chair', 'county-commission', OR_COUNTY_CHARTER, OR_COUNTY_CHARTER],
      ['multnomah-county-commissioners', 'county-commission', OR_COUNTY_CHARTER, OR_COUNTY_CHARTER],
      ['board-of-commissioners-local', 'county-commission', OR_COUNTY_CHARTER, OR_COUNTY_CHARTER],
      [
        'umatilla-county-board-of-commissioners',
        'county-commission',
        OR_COUNTY_CYCLE,
        OR_COUNTY_NONPARTISAN,
      ],
      [
        'malheur-county-court-commissioners',
        'county-commission',
        OR_COUNTY_COMMISSION,
        OR_COUNTY_PARTISAN,
      ],
      ['county-court-commissioners', 'county-commission', OR_COUNTY_COMMISSION, OR_COUNTY_CHARTER],
      ['county-judge', 'county-executive', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-judge-ballot-not-known', 'county-executive', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['sheriff', 'sheriff', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-clerk', 'county-clerk', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-assessor', 'county-assessor', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-treasurer', 'county-treasurer', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['district-attorney', 'district-attorney', OR_COUNTY_DA, OR_COUNTY_NONPARTISAN],
      ['county-surveyor', 'county-row-other', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-auditor', 'county-row-other', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
      ['county-legal-counsel', 'county-row-other', OR_COUNTY_CYCLE, OR_COUNTY_NONPARTISAN],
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
    // Verified partisan status per county (Marion & Malheur partisan; Columbia/Yamhill, Deschutes,
    // Union, Umatilla nonpartisan; unverified statutory/charter commissions null); officers and
    // district attorneys are nonpartisan.
    expect(offices.map((o) => o.partisan?.value ?? null)).toEqual([
      null,
      true,
      false,
      false,
      false,
      false,
      false,
      null,
      false,
      true,
      null,
      false,
      null,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    const byKey = new Map(offices.map((o) => [o.key, o]));
    const board = byKey.get('board-of-commissioners');
    const deschutesBoard = byKey.get('deschutes-county-board-of-commissioners');
    const local = byKey.get('board-of-commissioners-local');
    const court = byKey.get('county-court-commissioners');
    expect([
      board?.body_size?.value,
      deschutesBoard?.body_size?.value,
      court?.body_size?.value,
    ]).toEqual([3, 5, 2]);
    expect([
      board?.elected_in_part?.value,
      deschutesBoard?.elected_in_part?.value,
      court?.elected_in_part?.value,
    ]).toEqual([true, true, true]);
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

  it('every Oregon county gets one governing body and its verified elected row offices', () => {
    // The family's share of the full-state check: each of the 36 county units matches exactly one
    // governing-body entry, so none is left without an office or the placeholder.
    const bodies = [
      'board-of-commissioners',
      'marion-county-board-of-commissioners',
      'columbia-yamhill-board-of-commissioners',
      'deschutes-county-board-of-commissioners',
      'union-county-board-of-commissioners',
      'multnomah-county-chair',
      'board-of-commissioners-local',
      'umatilla-county-board-of-commissioners',
      'malheur-county-court-commissioners',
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
      ['board-of-commissioners', 14],
      ['marion-county-board-of-commissioners', 1],
      ['columbia-yamhill-board-of-commissioners', 2],
      ['deschutes-county-board-of-commissioners', 1],
      ['union-county-board-of-commissioners', 1],
      ['multnomah-county-chair', 1],
      ['board-of-commissioners-local', 8],
      ['umatilla-county-board-of-commissioners', 1],
      ['malheur-county-court-commissioners', 1],
      ['county-court-commissioners', 6],
    ]);
    // A county court has a county judge, on one of the two judge entries.
    for (const name of OREGON_COUNTIES) {
      const judges = ['county-judge', 'county-judge-ballot-not-known'].filter((key) =>
        patternOf(key).test(name),
      );
      const isCountyCourt =
        patternOf('county-court-commissioners').test(name) ||
        patternOf('malheur-county-court-commissioners').test(name);
      expect(judges.length, name).toBe(isCountyCourt ? 1 : 0);
    }
    // Sheriff is elected in all 36 counties (applies_to: null); Clerk (29), Assessor (30),
    // Treasurer (28), Surveyor (13), Auditor (2), and Legal Counsel (1) match the Blue Book.
    const sheriffEntry = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'sheriff');
    expect(sheriffEntry?.applies_to).toBeNull();
    const expectedRowCounts: readonly [string, number][] = [
      ['county-clerk', 29],
      ['county-assessor', 30],
      ['county-treasurer', 28],
      ['county-surveyor', 13],
      ['county-auditor', 2],
      ['county-legal-counsel', 1],
    ];
    for (const [key, expectedCount] of expectedRowCounts) {
      const covered = OREGON_COUNTIES.filter((name) => patternOf(key).test(name));
      expect(covered, key).toHaveLength(expectedCount);
    }
    expect(CHARTER_COUNTIES.filter((name) => patternOf('county-clerk').test(name))).toEqual([
      'Jackson County',
      'Josephine County',
    ]);
    expect(CHARTER_COUNTIES.filter((name) => patternOf('county-assessor').test(name))).toEqual([
      'Jackson County',
      'Josephine County',
      'Lane County',
    ]);
    expect(CHARTER_COUNTIES.filter((name) => patternOf('county-treasurer').test(name))).toEqual([
      'Josephine County',
    ]);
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
        ['Crook County Surveyor', 'county-row-other', 1, false, 'tiger:county:41013'],
      ]),
    );
    // Multnomah County: charter board Chair + Districts 1-4 plus elected Auditor, District Attorney, and Sheriff.
    expect(unitOffices(MULTNOMAH)).toEqual([
      ['Multnomah County Auditor', 'county-row-other', 1, false, 'tiger:county:41051'],
      [
        'Multnomah County Board of Commissioners, Chair',
        'county-commission',
        1,
        false,
        'tiger:county:41051',
      ],
      [
        'Multnomah County Commissioner, District 1',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-1`,
      ],
      [
        'Multnomah County Commissioner, District 2',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-2`,
      ],
      [
        'Multnomah County Commissioner, District 3',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-3`,
      ],
      [
        'Multnomah County Commissioner, District 4',
        'county-commission',
        1,
        false,
        `parent_fallback:${MULTNOMAH}:district-4`,
      ],
      ['Multnomah County District Attorney', 'district-attorney', 1, false, 'tiger:county:41051'],
      ['Multnomah County Sheriff', 'sheriff', 1, false, 'tiger:county:41051'],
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
        ['2030-05-21', 'primary', null],
        ['2030-11-05', 'general', null],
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
    expect(electionDates(MULTNOMAH, 'Multnomah County Board of Commissioners, Chair')).toEqual([]);
  });

  it('county pay is left to the county', () => {
    const offices = [MARION, HARNEY, CROOK, MULTNOMAH].flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(6 + 7 + 8 + 8);
    expect(offices.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
});

const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'or');
const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Oregon statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: orRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) throw new Error(`no county entry ${key}`);
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The county governing body's powers (a board of commissioners, a county court, or a charter
  // board): the comprehensive plan and zoning (ORS 215.050(1)), the request for a strategic
  // investment exemption (285C.609(1)), the wage floors 653.017(3) leaves local governments, the
  // jail's inspection (169.040(1)), public health policy (431.415(1)(a)), county road standards
  // (368.036(1)), the budget and levy (294.456(1)(a)), county pay (204.116(1)) and the pool of the
  // property value appeals board (309.067(1)(a)).
  const GOVERNING_BODY: [string, number][] = [
    ['zoning-land-use', 3],
    ['tax-abatements', 2],
    ['local-wage-labor-standards', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['local-transport-funding', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['assessment-appeals', 1],
  ];

  const CASES: [unit: string, title: string, key: string, powers: [string, number][]][] = [
    [MARION, 'Marion County Board of Commissioners', 'board-of-commissioners', GOVERNING_BODY],
    [HARNEY, 'Harney County Court, Commissioners', 'county-court-commissioners', GOVERNING_BODY],
    [HARNEY, 'Harney County Judge', 'county-judge', GOVERNING_BODY],
    [CROOK, 'Crook County Judge', 'county-judge-ballot-not-known', GOVERNING_BODY],
    [MARION, 'Marion County Sheriff', 'sheriff', [['jail-and-patrol', 3]]],
    [
      MARION,
      'Marion County Clerk',
      'county-clerk',
      [
        ['election-administration', 3],
        ['assessment-appeals', 1],
      ],
    ],
    [MARION, 'Marion County Assessor', 'county-assessor', [['property-assessment', 3]]],
    [MARION, 'Marion County Treasurer', 'county-treasurer', [['public-fund-investment', 2]]],
    [MARION, 'Marion County District Attorney', 'district-attorney', [['charging-decisions', 3]]],
    [
      MULTNOMAH,
      'Multnomah County District Attorney',
      'district-attorney',
      [['charging-decisions', 3]],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = entry(key);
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
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
      }
      // Every power of this family cites the Oregon Revised Statutes on the Legislature's host.
      for (const power of written.powers) {
        expect(power.source_url.startsWith(ORS), `${key} ${power.power}`).toBe(true);
      }
    }
    const sheriff = powersOf(mergedOffice(MARION, 'Marion County Sheriff').slug);
    expect(sheriff.map((r) => [r.quote, r.source_url])).toEqual([
      [
        'The sheriff is the chief executive officer and conservator of the peace of the county. In the execution of the office of sheriff, it is the sheriff’s duty to: (1) Arrest and commit to prison all persons who break the peace, or attempt to break it, and all persons guilty of public offenses.',
        `${ORS}ors206.html`,
      ],
    ]);
    // The governing body's list is one list, quoted the same on each of its four entries.
    const board = entry('board-of-commissioners').powers;
    for (const key of [
      'county-court-commissioners',
      'county-judge',
      'county-judge-ballot-not-known',
    ]) {
      expect(entry(key).powers, key).toEqual(board);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // ORS 455.040(1) makes the state building code uniform and bars a different county code, so the
    // commission's building-code default is not carried; every other default is, with its quote.
    const commission = powersOf(mergedOffice(MARION, 'Marion County Board of Commissioners').slug);
    const commissionDefaults = [...(defaults.get('county-commission')?.keys() ?? [])];
    expect(commissionDefaults).toContain('building-energy-codes');
    expect(commission.map((r) => r.power_id)).not.toContain('building-energy-codes');
    expect(commission.map((r) => r.power_id).sort()).toEqual(
      [
        ...commissionDefaults.filter((power) => power !== 'building-energy-codes'),
        'assessment-appeals',
      ].sort(),
    );
    expect(commission.every((r) => r.quote !== null)).toBe(true);
    // ORS 246.110 makes the Secretary of State the chief elections officer, so the clerk's
    // statewide-rules default is not carried.
    const clerk = powersOf(mergedOffice(MARION, 'Marion County Clerk').slug);
    expect(defaults.get('county-clerk')?.has('election-rules-enforcement')).toBe(true);
    expect(clerk.map((r) => r.power_id).sort()).toEqual([
      'assessment-appeals',
      'election-administration',
    ]);
    // The county judge's type has no national default; its rows are the county court's.
    expect(defaults.get('county-executive')).toBeUndefined();
    expect(
      powersOf(mergedOffice(HARNEY, 'Harney County Judge').slug)
        .map((r) => [r.power_id, r.relevance, r.quote])
        .sort(byPower),
    ).toEqual(
      powersOf(mergedOffice(HARNEY, 'Harney County Court, Commissioners').slug)
        .map((r) => [r.power_id, r.relevance, r.quote])
        .sort(byPower),
    );
    // A default the statute grants keeps its relevance where the quote gives the body the decision.
    for (const [type, title] of [
      ['sheriff', 'Marion County Sheriff'],
      ['district-attorney', 'Marion County District Attorney'],
      ['county-assessor', 'Marion County Assessor'],
      ['county-treasurer', 'Marion County Treasurer'],
    ] as const) {
      expect(
        powersOf(mergedOffice(MARION, title).slug).map((r) => [r.power_id, r.relevance]),
        title,
      ).toEqual([...(defaults.get(type) ?? [])]);
    }
    // The charter or ordinance boards carry the same statutory county-governing-body powers on the
    // placeholder template entry, while the expanded placeholder office takes none (PIPE-expand
    // step 2).
    expect(entry('board-of-commissioners-local').powers).toEqual(
      entry('board-of-commissioners').powers,
    );
    expect(
      powersOf(mergedOffice(MULTNOMAH, 'Multnomah County Board of Commissioners, Chair').slug)
        .length,
    ).toBeGreaterThan(0);
  });

  it('terms start as the law says', () => {
    // ORS 204.020(1): the officers ORS 204.005 elects (commissioners, sheriff, clerk, assessor and
    // treasurer) begin on the first Monday of January after the election.
    const rule = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    for (const key of [
      'board-of-commissioners',
      'county-court-commissioners',
      'sheriff',
      'county-clerk',
      'county-assessor',
      'county-treasurer',
    ]) {
      const start = entry(key).term_start;
      expect(start?.value, key).toEqual(rule);
      expect(start?.citation, key).toBe('ORS 204.020(1)');
      expect(start?.source_url, key).toBe(`${ORS}ors204.html`);
    }
    // Or. Const. Art. II, § 14: every officer but the Governor elected at a general election
    // assumes office on the first Monday in January after it (the county judge and the district
    // attorney, whom ORS 204.005 does not elect).
    for (const key of ['county-judge', 'county-judge-ballot-not-known', 'district-attorney']) {
      const start = entry(key).term_start;
      expect(start?.value, key).toEqual(rule);
      expect(start?.citation, key).toBe('Or. Const. Art. II, § 14');
      expect(start?.source_url, key).toBe(
        'https://www.oregonlegislature.gov/bills_laws/Pages/OrConst.aspx',
      );
    }
    // The charter or ordinance boards: their charters were not read, so no rule is written.
    expect(entry('board-of-commissioners-local').term_start).toBeNull();
  });
});
