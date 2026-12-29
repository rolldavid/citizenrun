// Arizona's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Cochise County (04003, a county between 100,000 and 175,000 persons, whose board
// size 11-211(B) lets its voters change), Greenlee County (04011, three supervisors), Maricopa
// County (04013, five supervisors) and Pinal County (04021, five supervisors), with the counties
// part composed alone on the federal holiday list. Every expected value is written by hand from the
// fragment, the cited sections and the capture's listing rows; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azRules } from '@citizenrun/rules/states/az';
import {
  AZ_COUNTY_CLERK,
  AZ_COUNTY_PARTISAN,
  AZ_COUNTY_QUADRENNIAL,
  azCountiesPart,
} from '@citizenrun/rules/states/az/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'az', 'counties');

const COCHISE_COUNTY = 'census:100237'; // population 125,773
const GREENLEE_COUNTY = 'census:160814'; // population 9,410
const MARICOPA_COUNTY = 'census:160815'; // population 4,673,096
const PINAL_COUNTY = 'census:160817'; // population 513,862
const ALL = [COCHISE_COUNTY, GREENLEE_COUNTY, MARICOPA_COUNTY, PINAL_COUNTY];

const federal = (year: number) => ({ state: 'AZ', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Arizona part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !azCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !azCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AZ', holidays: federal, parts: [azCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'az-counties-'));
  const templatePath = join(tmp, 'az.yaml');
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

type Row = [string, string, number, boolean];

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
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

/** The officers of art. XII, § 3 and the clerk of art. VI, § 23 in every county. */
function officers(county: string): Row[] {
  return [
    [`${county} Assessor`, 'county-assessor', 1, false],
    [`${county} Attorney`, 'district-attorney', 1, false],
    [`${county} Clerk of the Superior Court`, 'county-row-other', 1, false],
    [`${county} Recorder`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
}

function supervisors(county: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Board of Supervisors, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

// The window from 400 days before 16 November 2026 to 1,095 days after it holds 2028's elections:
// the second to last Tuesday of July 2028 is the 18th (16-201) and the general election November 7
// (16-211); the parties are those of the 2024 county primary ballots.
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-07-18', 'primary', 'democratic'],
  ['2028-07-18', 'primary', 'green'],
  ['2028-07-18', 'primary', 'libertarian'],
  ['2028-07-18', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Arizona counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'AZ' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'AZ',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const offices = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    expect(offices).toHaveLength(10);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [AZ_COUNTY_CLERK, AZ_COUNTY_QUADRENNIAL].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([AZ_COUNTY_PARTISAN]);
    expect([...azCountiesPart.schedules].sort()).toEqual(
      [AZ_COUNTY_CLERK, AZ_COUNTY_QUADRENNIAL].sort(),
    );
    expect(azCountiesPart.trackSets).toEqual([AZ_COUNTY_PARTISAN]);
    // County officers' salaries are fixed by 11-419 and the clerk's by 12-281.
    expect(whole.template.county_pay).toBe('statute');
    expect(azCountiesPart.countyPay).toBeDefined();
  });

  it('supervisors follow the population threshold', () => {
    // 11-211(A): five members in a county of 175,000 persons or more, three in a smaller one.
    for (const [key, name] of [
      [MARICOPA_COUNTY, 'Maricopa County'],
      [PINAL_COUNTY, 'Pinal County'],
    ] as const) {
      expect(countyOffices(key)).toEqual(
        [...supervisors(name, 5), ...officers(name)].sort(byTitle),
      );
    }
    expect(countyOffices(GREENLEE_COUNTY)).toEqual(
      [...supervisors('Greenlee County', 3), ...officers('Greenlee County')].sort(byTitle),
    );
    // Cochise County: between 100,000 and 175,000 persons its voters may change the size
    // (11-211(B), (C)), so its board is the placeholder entry's office.
    expect(countyOffices(COCHISE_COUNTY)).toEqual(
      [
        ['Cochise County Board of Supervisors', 'county-commission', 1, true] as Row,
        ...officers('Cochise County'),
      ].sort(byTitle),
    );
    const district = officeByTitle(
      MARICOPA_COUNTY,
      'Maricopa County Board of Supervisors, District 3',
    );
    expect([district.body_size, district.term_years, district.partisan]).toEqual([5, 4, true]);
    expect(district.district_key).toBe(`parent_fallback:${MARICOPA_COUNTY}:district-3`);
  });

  it('county officers are elected with the President', () => {
    for (const office of ['Sheriff', 'Attorney', 'Recorder', 'Treasurer', 'Assessor']) {
      expect(electionDates(MARICOPA_COUNTY, `Maricopa County ${office}`), office).toEqual(
        ELECTED_2028,
      );
    }
    expect(
      electionDates(GREENLEE_COUNTY, 'Greenlee County Board of Supervisors, District 2'),
    ).toEqual(ELECTED_2028);
    // The placeholder board takes its entry's schedule (PIPE-expand step 2).
    expect(electionDates(COCHISE_COUNTY, 'Cochise County Board of Supervisors')).toEqual(
      ELECTED_2028,
    );
  });

  it('the clerk has no elections until its years are known', () => {
    for (const [key, name] of [
      [MARICOPA_COUNTY, 'Maricopa County'],
      [GREENLEE_COUNTY, 'Greenlee County'],
    ] as const) {
      expect(electionDates(key, `${name} Clerk of the Superior Court`)).toEqual([]);
    }
  });

  it('the nomination window and the write-in paper', () => {
    const sheriff = officeByTitle(MARICOPA_COUNTY, 'Maricopa County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // 150 days before July 18, 2028 is Saturday, February 19; Monday the 21st is Washington's
    // Birthday, so the window opens Tuesday the 22nd. The 120th day is Monday, March 20. The
    // write-in paper: from that Tuesday to the sixtieth day, Friday, May 19.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['party_primary', '2028-02-22', '2028-03-20'],
      ['write_in', '2028-02-22', '2028-05-19'],
    ]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    // The independent petition has the primary's window; the general election's write-in paper
    // runs from Monday, June 12 (June 10 is a Saturday) to Friday, September 8.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['independent', '2028-02-22', '2028-03-20'],
      ['write_in', '2028-06-12', '2028-09-08'],
    ]);
  });

  it('county pay follows the population line of 11-419', () => {
    const pay = (key: string, title: string) => officeByTitle(key, title).pay_annual_cents;
    // Maricopa County: five hundred thousand persons or more (2026's column, from January 1, 2025).
    expect(pay(MARICOPA_COUNTY, 'Maricopa County Sheriff')).toBe(12_082_400);
    expect(pay(MARICOPA_COUNTY, 'Maricopa County Board of Supervisors, District 1')).toBe(
      9_660_000,
    );
    expect(pay(MARICOPA_COUNTY, 'Maricopa County Clerk of the Superior Court')).toBe(9_660_000);
    // Greenlee and Cochise counties: fewer.
    expect(pay(GREENLEE_COUNTY, 'Greenlee County Board of Supervisors, District 1')).toBe(
      8_380_000,
    );
    expect(pay(GREENLEE_COUNTY, 'Greenlee County Attorney')).toBe(14_367_800);
    expect(pay(COCHISE_COUNTY, 'Cochise County Recorder')).toBe(8_380_000);
    // The placeholder board's entry carries no pay.
    expect(pay(COCHISE_COUNTY, 'Cochise County Board of Supervisors')).toBeNull();
    // Pinal has five supervisors, but its 2020 Census count is below the distinct salary line.
    expect(pay(PINAL_COUNTY, 'Pinal County Board of Supervisors, District 1')).toBe(8_380_000);
    expect(pay(PINAL_COUNTY, 'Pinal County Clerk of the Superior Court')).toBe(8_380_000);
    expect(pay(PINAL_COUNTY, 'Pinal County Recorder')).toBe(8_380_000);
    expect(officesOf(run, PINAL_COUNTY).filter((o) => o.pay_annual_cents !== null)).toHaveLength(
      11,
    );
  });

  it('elections follow the schedules', () => {
    for (const key of ALL) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2025-10-12', office.title).toBe(true);
          expect(election.election_date <= '2029-11-15', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
          expect(election.election_date.startsWith('2028-'), office.title).toBe(true);
        }
      }
    }
  });
});

// The statute pass (D-941, D-942): the merged template data/templates/az, expanded with the
// registered module over the same saved county units. Each expected power, relevance and URL is
// written by hand from the cited sections; the quotes are compared with the merged entries.
describe('Arizona statute pass, county', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'az');
  const ARS = 'https://www.azleg.gov/ars/';
  const URL = {
    boardPowers: `${ARS}11/00251.htm`,
    zoning: `${ARS}11/00811.htm`,
    codes: `${ARS}11/00861.htm`,
    minimumWage: `${ARS}23/00364.htm`,
    health: `${ARS}36/00182.htm`,
    salaries: `${ARS}11/00409.htm`,
    electionBoards: `${ARS}16/00531.htm`,
    equalization: `${ARS}42/16102.htm`,
    sheriff: `${ARS}11/00441.htm`,
    prosecutor: `${ARS}11/00532.htm`,
    precinctRegisters: `${ARS}16/00168.htm`,
    investment: `${ARS}35/00323.htm`,
    assessor: `${ARS}42/13051.htm`,
    boardTerm: `${ARS}11/00211.htm`,
    officerTerm: 'https://www.azleg.gov/const/12/3.htm',
    clerkTerm: 'https://www.azleg.gov/const/6/23.htm',
  };
  type PowerRow = [string, number, string | null];

  // The board's powers in every county whose board size the statute fixes, by power id.
  const BOARD: PowerRow[] = [
    ['building-energy-codes', 3, URL.codes],
    ['election-administration', 2, URL.boardPowers],
    ['local-transport-funding', 2, URL.boardPowers],
    ['local-wage-labor-standards', 2, URL.minimumWage],
    ['police-jail-budget', 2, URL.boardPowers],
    ['poll-worker-appointments', 3, URL.electionBoards],
    ['property-tax-levy', 3, URL.boardPowers],
    ['public-employee-bargaining', 2, URL.salaries],
    ['public-health-programs', 3, URL.health],
    ['public-hospital-governance', 3, URL.boardPowers],
    ['zoning-land-use', 3, URL.zoning],
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: azRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function countyEntry(key: string) {
    const entry = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function mergedOffice(jurisdiction: string, title: string) {
    const found = officesOf(merged, jurisdiction).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(jurisdiction: string, title: string) {
    const office = mergedOffice(jurisdiction, title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .slice()
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function rowsOf(jurisdiction: string, title: string): PowerRow[] {
    return powersOf(jurisdiction, title).map((p): PowerRow => [
      p.power_id,
      p.relevance,
      p.source_url,
    ]);
  }

  it('statute powers carry their quotes', () => {
    const cases: [string, string, string, PowerRow[]][] = [
      [
        MARICOPA_COUNTY,
        'Maricopa County Board of Supervisors, District 1',
        'board-of-supervisors-five',
        BOARD,
      ],
      [
        GREENLEE_COUNTY,
        'Greenlee County Board of Supervisors, District 2',
        'board-of-supervisors-three',
        // 42-16102(A): the board of a county under 500,000 persons is its board of equalization.
        [['assessment-appeals', 2, URL.equalization], ...BOARD],
      ],
      [PINAL_COUNTY, 'Pinal County Sheriff', 'sheriff', [['jail-and-patrol', 3, URL.sheriff]]],
      [
        GREENLEE_COUNTY,
        'Greenlee County Attorney',
        'county-attorney',
        [['charging-decisions', 3, URL.prosecutor]],
      ],
      [
        MARICOPA_COUNTY,
        'Maricopa County Recorder',
        'county-recorder',
        [['election-administration', 2, URL.precinctRegisters]],
      ],
      [
        COCHISE_COUNTY,
        'Cochise County Treasurer',
        'county-treasurer',
        [['public-fund-investment', 2, URL.investment]],
      ],
      [
        MARICOPA_COUNTY,
        'Maricopa County Assessor',
        'county-assessor',
        [['property-assessment', 3, URL.assessor]],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      expect(rowsOf(jurisdiction, title), title).toEqual(expected);
      const entry = countyEntry(key);
      for (const row of powersOf(jurisdiction, title)) {
        const cited = entry.powers.find((p) => p.power === row.power_id);
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(cited?.quote);
      }
    }
    // The sheriff's quote is the jail clause of 11-441(A)(5).
    expect(powersOf(PINAL_COUNTY, 'Pinal County Sheriff')[0]?.quote).toBe(
      'Take charge of and keep the county jail, including a county jail under the jurisdiction of a county jail district, and the prisoners in the county jail.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's national default that no Arizona section quoted is not carried.
    for (const [key, title] of [
      [MARICOPA_COUNTY, 'Maricopa County Board of Supervisors, District 4'],
      [GREENLEE_COUNTY, 'Greenlee County Board of Supervisors, District 1'],
    ] as const) {
      expect(
        rowsOf(key, title).map(([id]) => id),
        title,
      ).not.toContain('tax-abatements');
    }
    // A county of 500,000 persons or more has no county board of equalization (42-16102(B)), so
    // the five-member entry, which spans that line, carries no assessment appeals.
    expect(
      rowsOf(MARICOPA_COUNTY, 'Maricopa County Board of Supervisors, District 1').map(([id]) => id),
    ).not.toContain('assessment-appeals');
    // The default kept its id and relevance with its statute: the assessor's valuation.
    expect(rowsOf(GREENLEE_COUNTY, 'Greenlee County Assessor')).toEqual([
      ['property-assessment', 3, URL.assessor],
    ]);
    // The clerk of the superior court is a county-row-other office with no national default; it
    // carries its cited A.R.S. § 12-286 trust-fund investment power.
    expect(rowsOf(MARICOPA_COUNTY, 'Maricopa County Clerk of the Superior Court')).toEqual([
      ['public-fund-investment', 2, 'https://www.azleg.gov/ars/12/00286.htm'],
    ]);
    // A placeholder board has no powers until its size is read (PIPE-expand step 2).
    expect(powersOf(COCHISE_COUNTY, 'Cochise County Board of Supervisors')).toEqual([]);
  });

  it('terms start as the law says', () => {
    const januaryFirst = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    // 11-211(A): supervisors enter on their duties on January 1 after their election, whatever the
    // board's size.
    for (const key of [
      'board-of-supervisors-five',
      'board-of-supervisors-three',
      'county-commission-placeholder',
    ]) {
      const entry = countyEntry(key);
      expect(entry.term_start?.value, key).toEqual(januaryFirst);
      expect(entry.term_start?.source_url, key).toBe(URL.boardTerm);
      expect(entry.term_start?.citation, key).toBe('A.R.S. § 11-211(A)');
    }
    // Art. XII, § 3: the officers' terms begin on the first of January next after the election.
    for (const key of [
      'sheriff',
      'county-attorney',
      'county-recorder',
      'county-treasurer',
      'county-assessor',
    ]) {
      const entry = countyEntry(key);
      expect(entry.term_start?.value, key).toEqual(januaryFirst);
      expect(entry.term_start?.source_url, key).toBe(URL.officerTerm);
    }
    // Art. VI, § 23: the clerk's term runs from the first Monday in January after the election.
    const clerk = countyEntry('clerk-of-superior-court');
    expect(clerk.term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
    expect(clerk.term_start?.source_url).toBe(URL.clerkTerm);
  });
});
