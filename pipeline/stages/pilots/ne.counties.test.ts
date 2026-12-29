// Nebraska's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Arthur County (31005, population 423), Butler County (31023, a county under
// township organization), Douglas County (31055, more than 400,000 inhabitants) and Lancaster
// County (31109), with the counties part composed alone on the federal holiday list. Every expected
// value is written by hand from the fragment, the cited sections and the capture's listing rows;
// only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neRules } from '@citizenrun/rules/states/ne';
import {
  NE_COUNTY_NONPARTISAN,
  NE_COUNTY_PARTISAN,
  neCountiesPart,
} from '@citizenrun/rules/states/ne/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planOfficeSlugTransfers } from '../../lib/slug.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'counties');

const ARTHUR_COUNTY = 'census:190785'; // population 423
const BUTLER_COUNTY = 'census:169486'; // population 8,439; township organization
const DOUGLAS_COUNTY = 'census:184115'; // population 601,158
const LANCASTER_COUNTY = 'census:169505'; // population 332,857

const federal = (year: number) => ({ state: 'NE', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Nebraska part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !neCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !neCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'NE', holidays: federal, parts: [neCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ne-counties-'));
  const templatePath = join(tmp, 'ne.yaml');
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

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): [string, string, number, boolean][] {
  return officesOf(run, key)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort(byTitle);
}

function districts(prefix: string, count: number, type = 'county-commission') {
  return Array.from({ length: count }, (_, i): [string, string, number, boolean] => [
    `${prefix}, District ${String(i + 1)}`,
    type,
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

function elected(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'legal_marijuana_now'],
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 32-401 and 32-403: the primary of 12 May 2026 and the general of 3 November 2026; the window
// from 400 days before 16 November 2026 to 1,095 days after it holds 2026 and 2028.
const ELECTED_2026 = elected('2026-05-12', '2026-11-03');
const ELECTED_2028 = elected('2028-05-09', '2028-11-07');

describe('Nebraska counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'NE' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'NE',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices).toHaveLength(26);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      NE_COUNTY_NONPARTISAN,
      NE_COUNTY_PARTISAN,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual([
      NE_COUNTY_NONPARTISAN,
      NE_COUNTY_PARTISAN,
    ]);
    expect([...neCountiesPart.schedules].sort()).toEqual([
      NE_COUNTY_NONPARTISAN,
      NE_COUNTY_PARTISAN,
    ]);
    expect([...neCountiesPart.trackSets].sort()).toEqual([
      NE_COUNTY_NONPARTISAN,
      NE_COUNTY_PARTISAN,
    ]);
    // County pay is left to each county board (23-1114), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(neCountiesPart.countyPay).toBeUndefined();
  });

  it('each saved unit expands to its offices', () => {
    // Arthur County: below 3,500 (no assessor, 32-519), 7,000 (no clerk of the district court,
    // 32-524) and 20,000 (no register of deeds, 32-518) inhabitants; three commissioners (23-148).
    expect(countyOffices(ARTHUR_COUNTY)).toEqual(
      [
        ...districts('Arthur County Board of Commissioners', 3),
        ['Arthur County Attorney', 'district-attorney', 1, false],
        ['Arthur County Clerk', 'county-clerk', 1, false],
        ['Arthur County Sheriff', 'sheriff', 1, false],
        ['Arthur County Surveyor', 'county-row-other', 1, false],
        ['Arthur County Treasurer', 'county-treasurer', 1, false],
      ].sort(byTitle),
    );
    // Butler County: seven supervisors (23-204), an assessor and a clerk of the district court.
    expect(countyOffices(BUTLER_COUNTY)).toEqual(
      [
        ...districts('Butler County Board of Supervisors', 7),
        ['Butler County Assessor', 'county-assessor', 1, false],
        ['Butler County Attorney', 'district-attorney', 1, false],
        ['Butler County Clerk', 'county-clerk', 1, false],
        ['Butler County Clerk of the District Court', 'county-row-other', 1, false],
        ['Butler County Sheriff', 'sheriff', 1, false],
        ['Butler County Surveyor', 'county-row-other', 1, false],
        ['Butler County Treasurer', 'county-treasurer', 1, false],
      ].sort(byTitle),
    );
    // Douglas County: seven commissioner districts (23-151), an engineer instead of a surveyor
    // (32-526), a register of deeds and a public defender (23-3401).
    const douglas = [
      ...districts('Douglas County Board of Commissioners', 7),
      ['Douglas County Assessor', 'county-assessor', 1, false],
      ['Douglas County Attorney', 'district-attorney', 1, false],
      ['Douglas County Clerk', 'county-clerk', 1, false],
      ['Douglas County Clerk of the District Court', 'county-row-other', 1, false],
      ['Douglas County Engineer', 'county-row-other', 1, false],
      ['Douglas County Public Defender', 'county-row-other', 1, false],
      ['Douglas County Register of Deeds', 'county-row-other', 1, false],
      ['Douglas County Sheriff', 'sheriff', 1, false],
      ['Douglas County Treasurer', 'county-treasurer', 1, false],
    ];
    expect(countyOffices(DOUGLAS_COUNTY)).toEqual(douglas.sort(byTitle));
    // Lancaster County: the same officers, on a five-district commissioner board (Neb. Rev. Stat. 23-151(1)(b)).
    expect(countyOffices(LANCASTER_COUNTY)).toEqual(
      [
        ...districts('Lancaster County Board of Commissioners', 5),
        ...douglas
          .filter(([title]) => !String(title).includes('Commissioners'))
          .map(([title, ...rest]) => [String(title).replace('Douglas', 'Lancaster'), ...rest]),
      ].sort(byTitle),
    );
    // No county of the capture takes a placeholder office.
    for (const key of [ARTHUR_COUNTY, BUTLER_COUNTY, DOUGLAS_COUNTY, LANCASTER_COUNTY]) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('commissioner and supervisor counties differ', () => {
    // Each seat sits on its own district, its county's until a district layer exists.
    const district = (key: string, title: string) => officeByTitle(key, title).district_key;
    expect(district(DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 7')).toBe(
      `parent_fallback:${DOUGLAS_COUNTY}:district-7`,
    );
    expect(district(BUTLER_COUNTY, 'Butler County Board of Supervisors, District 4')).toBe(
      `parent_fallback:${BUTLER_COUNTY}:district-4`,
    );
    expect(district(ARTHUR_COUNTY, 'Arthur County Board of Commissioners, District 3')).toBe(
      `parent_fallback:${ARTHUR_COUNTY}:district-3`,
    );
    const body = (key: string, title: string) => officeByTitle(key, title).body_size;
    expect(body(DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 1')).toBe(7);
    expect(body(BUTLER_COUNTY, 'Butler County Board of Supervisors, District 1')).toBe(7);
    expect(body(ARTHUR_COUNTY, 'Arthur County Board of Commissioners, District 1')).toBe(3);
    expect(body(LANCASTER_COUNTY, 'Lancaster County Board of Commissioners, District 5')).toBe(5);
  });

  it('expanded 7-seat, 5-seat, and at-large commissioner counties match cleanly with slug preservation', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const boardEntries = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.office_type === 'county-commission');
    const matchKey = (county: string) =>
      boardEntries
        .filter(
          (e) =>
            (e.applies_to?.population_min ?? 0) <= 100_000 &&
            e.applies_to?.name_pattern !== null &&
            e.applies_to?.name_pattern !== undefined &&
            new RegExp(e.applies_to.name_pattern).test(`${county} County`),
        )
        .map((e) => e.key);
    for (const c of ['Adams', 'Buffalo', 'Hall', 'Kearney', 'Phelps']) {
      expect(matchKey(c), c).toEqual(['county-commissioners-7']);
    }
    for (const c of ['Antelope', 'Cass', 'Lancaster', 'Otoe', 'Sarpy', 'Webster', 'York']) {
      expect(matchKey(c), c).toEqual(['county-commissioners-5']);
    }
    expect(matchKey('Dakota')).toEqual(['county-commissioners-at-large-5']);
    for (const c of ['Hooker', 'Kimball', 'Rock', 'Thayer']) {
      expect(matchKey(c), c).toEqual(['county-commissioners-at-large-3']);
    }
    expect(matchKey('Arthur')).toEqual(['county-commissioners']);

    // Moving Adams County from 3 districts (county-commissioners) to 7 districts
    // (county-commissioners-7) preserves Districts 1-3 slugs 1-to-1.
    const adams = 'census:108352';
    const transfers = planOfficeSlugTransfers(
      new Map(
        [1, 2, 3].map((n) => [
          `${adams}|county-commissioners|parent_fallback:${adams}:district-${String(n)}`,
          `ne-adams-county-board-of-commissioners-district-${String(n)}`,
        ]),
      ),
      [1, 2, 3, 4, 5, 6, 7].map((n) => ({
        identity: `${adams}|county-commissioners-7|parent_fallback:${adams}:district-${String(n)}`,
        base: `ne-adams-county-board-of-commissioners-district-${String(n)}`,
        officeTypeId: 'county-commission',
        jurisdictionKey: adams,
        jurisdictionKind: 'county',
        districtKey: `parent_fallback:${adams}:district-${String(n)}`,
      })),
    );
    expect(transfers).toHaveLength(3);
    expect(transfers.map((t) => t.slug)).toEqual([
      'ne-adams-county-board-of-commissioners-district-1',
      'ne-adams-county-board-of-commissioners-district-2',
      'ne-adams-county-board-of-commissioners-district-3',
    ]);
  });

  it('county officers are elected in their dated years', () => {
    // The 1990 and 1994 cycles of 32-517 to 32-526 elect in 2026; the county clerk and the
    // register of deeds of a county over 400,000 in the 1996 and 1964 cycles, so in 2028.
    const elected2030 = [
      ['2030-05-14', 'primary', 'democratic'],
      ['2030-05-14', 'primary', 'legal_marijuana_now'],
      ['2030-05-14', 'primary', 'libertarian'],
      ['2030-05-14', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    for (const office of ['Clerk', 'Treasurer', 'Sheriff', 'Attorney', 'Assessor', 'Surveyor']) {
      const title = `Butler County ${office}`;
      expect(electionDates(BUTLER_COUNTY, title), title).toEqual([...ELECTED_2026, ...elected2030]);
    }
    expect(electionDates(BUTLER_COUNTY, 'Butler County Clerk of the District Court')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(LANCASTER_COUNTY, 'Lancaster County Register of Deeds')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(LANCASTER_COUNTY, 'Lancaster County Engineer')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(DOUGLAS_COUNTY, 'Douglas County Clerk')).toEqual(ELECTED_2028);
    expect(electionDates(DOUGLAS_COUNTY, 'Douglas County Register of Deeds')).toEqual(ELECTED_2028);
    expect(electionDates(DOUGLAS_COUNTY, 'Douglas County Sheriff')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
  });

  it("only Douglas County's districts have years a cited source gives", () => {
    // 32-528(1): the odd districts in 2026, the even in 2028.
    expect(
      electionDates(DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 1'),
    ).toEqual([
      ...ELECTED_2026,
      ['2030-05-14', 'primary', 'democratic'],
      ['2030-05-14', 'primary', 'legal_marijuana_now'],
      ['2030-05-14', 'primary', 'libertarian'],
      ['2030-05-14', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(
      electionDates(DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 2'),
    ).toEqual(ELECTED_2028);
    // Which district of a three-member board is elected in which year, and the years of a board
    // of supervisors (32-529), depend on each county's own history: not known yet (D-923).
    expect(
      electionDates(ARTHUR_COUNTY, 'Arthur County Board of Commissioners, District 1'),
    ).toEqual([]);
    expect(electionDates(BUTLER_COUNTY, 'Butler County Board of Supervisors, District 1')).toEqual(
      [],
    );
    // A public defender's cycle starts in each county's own year (32-523): not known yet.
    expect(electionDates(DOUGLAS_COUNTY, 'Douglas County Public Defender')).toEqual([]);
  });

  it('incumbents and others have separate deadlines', () => {
    const clerk = officeByTitle(BUTLER_COUNTY, 'Butler County Clerk');
    const primary = electionsOf(run, clerk.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    const tracks = tracksOf(run, primary?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on])).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17'],
      ['party_primary', '2026-01-05', '2026-03-02'],
      ['write_in', null, '2026-05-01'],
    ]);
    const general = electionsOf(run, clerk.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-08-03'],
      ['write_in', '2026-10-23'],
    ]);
  });

  it('county pay is left to the county board', () => {
    for (const key of [ARTHUR_COUNTY, BUTLER_COUNTY, DOUGLAS_COUNTY, LANCASTER_COUNTY]) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('elections follow the schedules', () => {
    for (const key of [ARTHUR_COUNTY, BUTLER_COUNTY, DOUGLAS_COUNTY, LANCASTER_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2025-10-12', office.title).toBe(true);
          expect(election.election_date <= '2030-11-15', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
  });
});

// The statute pass (D-941, D-942) on the merged template, data/templates/ne, expanded with the
// registered Nebraska module over the same captured counties. A county board's powers are the
// county's, which 23-103(1) gives to the board of commissioners or of supervisors.
const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
const BOARD_POWERS: [string, number, string][] = [
  ['zoning-land-use', 3, '23-114'],
  ['building-energy-codes', 2, '23-172'],
  ['property-tax-levy', 2, '77-1601'],
  ['assessment-appeals', 2, '77-1501'],
  ['police-jail-budget', 2, '23-120'],
  ['public-health-programs', 2, '71-1628'],
  ['local-transport-funding', 3, '39-1402'],
  ['public-employee-bargaining', 2, '23-1111'],
];

describe('Nebraska statute pass, county', () => {
  let merged: StateTemplate;
  let statuteRun: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'ne'));
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NE',
      officeTypeIds,
      powerIds,
      rules: neRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
    }
    merged = result.template;
    statuteRun = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'ne'),
      rules: neRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string) {
    const county = merged.government_types.find((t) => t.key === 'county');
    const found = county?.offices.find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return found;
  }

  type PowerRow = [string, number, string | null, string | null];

  /** Power rows ordered by power id: the expansion's order is not the template's. */
  function byPower(rows: PowerRow[]): PowerRow[] {
    return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  function powersOf(jurisdictionKey: string, title: string): PowerRow[] {
    const found = officesOf(statuteRun, jurisdictionKey).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const slug = found[0].slug;
    return byPower(
      statuteRun.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote]),
    );
  }

  it('statute powers carry their quotes', () => {
    // Each office of a core type whose statute grants a listed power, with the entry it comes from.
    const cases: [string, string, string, [string, number, string][]][] = [
      [
        'county-commissioners',
        ARTHUR_COUNTY,
        'Arthur County Board of Commissioners, District 2',
        BOARD_POWERS,
      ],
      [
        'county-commissioners-5',
        LANCASTER_COUNTY,
        'Lancaster County Board of Commissioners, District 1',
        BOARD_POWERS,
      ],
      [
        'douglas-commissioner-district-5',
        DOUGLAS_COUNTY,
        'Douglas County Board of Commissioners, District 5',
        BOARD_POWERS,
      ],
      [
        'county-supervisors',
        BUTLER_COUNTY,
        'Butler County Board of Supervisors, District 7',
        BOARD_POWERS,
      ],
      [
        'county-clerk',
        BUTLER_COUNTY,
        'Butler County Clerk',
        [['election-administration', 3, '32-218']],
      ],
      [
        'county-treasurer',
        DOUGLAS_COUNTY,
        'Douglas County Treasurer',
        [['public-fund-investment', 2, '77-2315']],
      ],
      ['sheriff', ARTHUR_COUNTY, 'Arthur County Sheriff', [['jail-and-patrol', 3, '23-1710']]],
      [
        'county-attorney',
        LANCASTER_COUNTY,
        'Lancaster County Attorney',
        [['charging-decisions', 3, '23-1201']],
      ],
      [
        'county-assessor',
        BUTLER_COUNTY,
        'Butler County Assessor',
        [['property-assessment', 3, '77-1311']],
      ],
    ];
    for (const [key, county, title, powers] of cases) {
      const written = entry(key).powers;
      expect(
        written.map((p) => [p.power, p.relevance, p.source_url]),
        key,
      ).toEqual(powers.map(([power, relevance, section]) => [power, relevance, STATUTE + section]));
      expect(powersOf(county, title), title).toEqual(
        byPower(written.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote])),
      );
    }
    // Every Douglas County district and the supervisor boards carry the default board's powers.
    for (let n = 1; n <= 7; n += 1) {
      expect(entry(`douglas-commissioner-district-${String(n)}`).powers).toEqual(
        entry('county-commissioners').powers,
      );
    }
    expect(entry('county-supervisors').powers).toEqual(entry('county-commissioners').powers);
    expect(entry('county-commissioners').powers[0]?.quote).toBe(
      'The county board shall have power: (a) To create a planning commission with the powers and duties set forth in sections 23-114 to 23-114.05, 23-168.01 to 23-168.04, 23-172 to 23-174, 23-174.02, 23-373, and 23-376; (b) to make, adopt, amend, extend, and implement a county comprehensive development plan; (c) to adopt a zoning resolution, which shall have the force and effect of law;',
    );
    expect(powersOf(ARTHUR_COUNTY, 'Arthur County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        `${STATUTE}23-1710`,
        'It shall be the duty of the sheriff by himself or deputy to preserve the peace in his county, to ferret out crime, to apprehend and arrest all criminals',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The clerk of a county of more than 400,000 has no election power (32-218(1): the county has
    // an election commissioner, 32-207), and instead carries 23-1302(3)'s warrant-countersigning
    // power, replacing the county-clerk election defaults.
    expect(
      entry('county-clerk-over-400000').powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([['public-fund-investment', 1, 'Neb. Rev. Stat. § 23-1302(3)']]);
    expect(powersOf(DOUGLAS_COUNTY, 'Douglas County Clerk')).toEqual([
      [
        'public-fund-investment',
        1,
        `${STATUTE}23-1302`,
        '(3) To countersign all warrants issued by the board and signed by its chairperson;',
      ],
    ]);
    // The register of deeds is a county row office with no national defaults; it carries its cited
    // deed-tax collection and plat-recording powers.
    expect(powersOf(DOUGLAS_COUNTY, 'Douglas County Register of Deeds')).toEqual([
      [
        'property-tax-levy',
        1,
        `${STATUTE}76-903`,
        'When any deed subject to the tax imposed by section 76-901 is offered for recordation, the register of deeds shall ascertain and compute the amount of the tax due thereon and shall collect such amount as a prerequisite to acceptance of the deed for recordation.',
      ],
      [
        'zoning-land-use',
        1,
        `${STATUTE}23-1506`,
        'Plats and subdivisions are not authorized to be recorded if such plat or subdivision has not been approved by the city council, the village board of trustees, the agent of a city of the first or second class or of a village designated pursuant to section 19-916, or the governing body of the county, whichever is appropriate.',
      ],
    ]);
    // The statute list replaces the defaults: the board's tax-abatement and local wage defaults,
    // which no section read grants, are not carried, and every row it gives is quoted.
    const board = powersOf(DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 1');
    expect(board.map(([power]) => power)).not.toContain('tax-abatements');
    expect(board.map(([power]) => power)).not.toContain('local-wage-labor-standards');
    expect(board.every(([, , url, quote]) => url !== null && quote !== null)).toBe(true);
  });

  it('county terms start on the first Thursday after the first Tuesday in January', () => {
    // Neb. Const. art. XVII, sec. 5 starts county terms on the first Thursday after the first
    // Tuesday in January (on or after January 3 -> 2027-01-07 after the 2026 general).
    const county = merged.government_types.find((t) => t.key === 'county');
    expect(county?.offices.length).toBe(26);
    const firstThuAfterFirstTue = {
      kind: 'on_or_after',
      month: 1,
      from_day: 3,
      weekday: 'thu',
      year_offset: 1,
    };
    for (const office of county?.offices ?? []) {
      expect(office.term_start?.value, office.key).toEqual(firstThuAfterFirstTue);
      expect(office.term_start?.citation, office.key).toBe('Neb. Const. art. XVII, sec. 5');
    }
  });

  it('county assessors, district court clerks, and weed boards match verified Nov 3, 2026 ballots', () => {
    const assessorPattern = new RegExp(entry('county-assessor').applies_to?.name_pattern ?? '');
    const clerkPattern = new RegExp(
      entry('clerk-of-the-district-court').applies_to?.name_pattern ?? '',
    );
    const weedPattern = new RegExp(entry('county-weed-board').applies_to?.name_pattern ?? '');
    // All 17 ballot-proven assessors in counties under 3,501 people match.
    for (const name of [
      'Boyd County',
      'Brown County',
      'Deuel County',
      'Dundy County',
      'Franklin County',
      'Frontier County',
      'Garfield County',
      'Gosper County',
      'Greeley County',
      'Harlan County',
      'Hitchcock County',
      'Nance County',
      'Pawnee County',
      'Perkins County',
      'Rock County',
      'Sherman County',
      'Webster County',
    ]) {
      expect(assessorPattern.test(name), name).toBe(true);
    }
    // Clerk-ex-officio and open/unverified counties do not receive a false assessor office.
    for (const name of [
      'Arthur County',
      'Banner County',
      'Blaine County',
      'Garden County',
      'Grant County',
      'Hooker County',
      'Kimball County',
      'McPherson County',
      'Thomas County',
      'Wheeler County',
    ]) {
      expect(assessorPattern.test(name), name).toBe(false);
    }
    // Ballot-proven district court clerks in counties under 7,000 people match.
    for (const name of [
      'Antelope County',
      'Burt County',
      'Cherry County',
      'Clay County',
      'Dixon County',
      'Fillmore County',
      'Furnas County',
      'Kearney County',
      'Nuckolls County',
      'Sheridan County',
      'Thayer County',
      'Thurston County',
    ]) {
      expect(clerkPattern.test(name), name).toBe(true);
    }
    // Ex-officio and open/unverified counties do not receive a false court clerk office.
    for (const name of [
      'Arthur County',
      'Boone County',
      'Boyd County',
      'Garden County',
      'Kimball County',
      'Morrill County',
      'Polk County',
      'Valley County',
    ]) {
      expect(clerkPattern.test(name), name).toBe(false);
    }
    // Five counties with ballot-proven county weed control boards match.
    for (const name of [
      'Dawson County',
      'Fillmore County',
      'Hall County',
      'Holt County',
      'Thayer County',
    ]) {
      expect(weedPattern.test(name), name).toBe(true);
    }
    expect(weedPattern.test('Arthur County')).toBe(false);
  });
});
