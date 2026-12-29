// Mississippi's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Hinds County (28049, population 211,975), Issaquena County (28055, population
// 1,295) and Jackson County (28059, population 147,002), with the counties part composed alone on
// the federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msRules } from '@citizenrun/rules/states/ms';
import {
  MS_COUNTY_ELECTION_COMMISSION,
  MS_COUNTY_GENERAL,
  MS_COUNTY_PARTISAN,
  msCountiesPart,
} from '@citizenrun/rules/states/ms/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms', 'counties');

const HINDS_COUNTY = 'census:129264'; // population 211,975
const ISSAQUENA_COUNTY = 'census:168571'; // population 1,295
const JACKSON_COUNTY = 'census:184119'; // population 147,002
const COUNTIES = [HINDS_COUNTY, ISSAQUENA_COUNTY, JACKSON_COUNTY] as const;

const federal = (year: number) => ({ state: 'MS', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Mississippi part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !msCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !msCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MS', holidays: federal, parts: [msCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ms-counties-'));
  const templatePath = join(tmp, 'ms.yaml');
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

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The offices every county gets from the fragment, worked by hand from its entries. */
function expectedOffices(
  county: string,
  constableSeats: number,
  hasSeparateCollector: boolean,
): Row[] {
  const rows: Row[] = [
    [`${county} Chancery Clerk`, 'county-row-other', 1, false],
    [`${county} Circuit Clerk`, 'county-row-other', 1, false],
    [`${county} Constable`, 'county-row-other', constableSeats, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
    [`${county} Tax Assessor`, 'county-assessor', 1, false],
  ];
  if (hasSeparateCollector) {
    rows.push([`${county} Tax Collector`, 'county-treasurer', 1, false]);
  }
  for (let n = 1; n <= 5; n++) {
    rows.push([
      `${county} Board of Supervisors, District ${String(n)}`,
      'county-commission',
      1,
      false,
    ]);
    rows.push([`${county} Election Commissioner, District ${String(n)}`, 'county-clerk', 1, false]);
  }
  return rows.sort(byTitle);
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

// 23-15-191 (the second primary four weeks after the first from January 1, 2025) and Const. art.
// 12, sec. 252: the 2027 cycle; the window from 400 days before 16 November 2026 to 1,095 days after
// it holds 2027 and 2028.
const COUNTY_2027: [string, string, string | null][] = [
  ['2027-08-03', 'primary', 'democratic'],
  ['2027-08-03', 'primary', 'republican'],
  ['2027-08-31', 'primary_runoff', 'democratic'],
  ['2027-08-31', 'primary_runoff', 'republican'],
  ['2027-11-02', 'general', null],
];

describe('Mississippi counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MS' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'MS',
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
    expect(offices).toHaveLength(18);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(
      new Set([MS_COUNTY_GENERAL, MS_COUNTY_ELECTION_COMMISSION]),
    );
    expect(new Set(offices.map((o) => o.track_set))).toEqual(
      new Set([MS_COUNTY_PARTISAN, MS_COUNTY_ELECTION_COMMISSION]),
    );
    expect(msCountiesPart.schedules).toEqual([MS_COUNTY_GENERAL, MS_COUNTY_ELECTION_COMMISSION]);
    expect(msCountiesPart.trackSets).toEqual([MS_COUNTY_PARTISAN, MS_COUNTY_ELECTION_COMMISSION]);
    expect(whole.template.county_pay).toBe('mixed');
    const placeholders = offices.filter((o) => o.placeholder === true);
    expect(placeholders).toEqual([]);
  });

  it('each county expands sized constables and applicable separate tax collectors', () => {
    expect(
      officesOf(run, HINDS_COUNTY)
        .filter((o) => o.title.endsWith(' Constable'))
        .map((o) => [o.title, o.seats, o.placeholder]),
    ).toEqual([['Hinds County Constable', 5, false]]);
    expect(
      officesOf(run, ISSAQUENA_COUNTY)
        .filter((o) => o.title.endsWith(' Constable'))
        .map((o) => [o.title, o.seats, o.placeholder]),
    ).toEqual([['Issaquena County Constable', 2, false]]);
    expect(
      officesOf(run, JACKSON_COUNTY)
        .filter((o) => o.title.endsWith(' Constable'))
        .map((o) => [o.title, o.seats, o.placeholder]),
    ).toEqual([['Jackson County Constable', 4, false]]);
    expect(officesOf(run, HINDS_COUNTY).some((o) => o.title === 'Hinds County Tax Collector')).toBe(
      true,
    );
    expect(
      officesOf(run, ISSAQUENA_COUNTY).some((o) => o.title === 'Issaquena County Tax Collector'),
    ).toBe(false);
  });

  it('each saved unit expands to its offices', () => {
    expect(countyOffices(HINDS_COUNTY)).toEqual(expectedOffices('Hinds County', 5, true));
    expect(countyOffices(ISSAQUENA_COUNTY)).toEqual(expectedOffices('Issaquena County', 2, false));
    expect(countyOffices(JACKSON_COUNTY)).toEqual(expectedOffices('Jackson County', 4, true));
  });

  it('supervisors by district', () => {
    // Art. 6, sec. 170: five districts, each seat on its own district, the county's until a
    // district layer exists.
    for (const n of [1, 5]) {
      const supervisor = officeByTitle(
        HINDS_COUNTY,
        `Hinds County Board of Supervisors, District ${String(n)}`,
      );
      expect(supervisor.district_key).toBe(`parent_fallback:${HINDS_COUNTY}:district-${String(n)}`);
      expect(supervisor.body_size).toBe(5);
    }
  });

  it('elections follow the schedules', () => {
    for (const office of ['Sheriff', 'Chancery Clerk', 'Tax Assessor', 'Surveyor']) {
      const title = `Issaquena County ${office}`;
      expect(electionDates(ISSAQUENA_COUNTY, title), title).toEqual(COUNTY_2027);
    }
    expect(
      electionDates(JACKSON_COUNTY, 'Jackson County Board of Supervisors, District 3'),
    ).toEqual(COUNTY_2027);
    // 23-15-213(2) and (4): Districts Two and Four in 2027, One, Three and Five in 2028, each with
    // its runoff four weeks after the general.
    expect(electionDates(HINDS_COUNTY, 'Hinds County Election Commissioner, District 2')).toEqual([
      ['2027-11-02', 'general', null],
      ['2027-11-30', 'general_runoff', null],
    ]);
    expect(electionDates(HINDS_COUNTY, 'Hinds County Election Commissioner, District 5')).toEqual([
      ['2028-11-07', 'general', null],
      ['2028-12-05', 'general_runoff', null],
    ]);
  });

  it('the qualifying deadline and the petitions', () => {
    const sheriff = officeByTitle(HINDS_COUNTY, 'Hinds County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // The state calendar opens qualifying January 4. Section 23-15-299 sets the deadline.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2027-01-04', '2027-02-01']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.petition_due]),
    ).toEqual([['independent', '2027-02-01', '2027-02-01']]);
    const runoff = electionsOf(run, sheriff.slug).find((e) => e.kind === 'primary_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
    const commissioner = officeByTitle(
      HINDS_COUNTY,
      'Hinds County Election Commissioner, District 4',
    );
    const commission = electionsOf(run, commissioner.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, commission?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['nonpartisan', '2027-02-01'],
    ]);
  });

  it('the qualifying fee and the eligibility rows', () => {
    // 23-15-297(1)(e) and (3)(d): $100 for the sheriff's party and independent filers; the
    // commissioners' petition (23-15-213(3)) carries no fee.
    const sheriff = officeByTitle(HINDS_COUNTY, 'Hinds County Sheriff');
    const sheriffTracks = electionsOf(run, sheriff.slug)
      .filter((e) => e.kind === 'primary' || e.kind === 'general')
      .flatMap((e) => tracksOf(run, e.source_key))
      .map((t) => [t.track, t.fee_cents]);
    expect(sheriffTracks).toEqual([
      ['party_primary', 10_000],
      ['party_primary', 10_000],
      ['independent', 10_000],
    ]);
    const commissioner = officeByTitle(
      HINDS_COUNTY,
      'Hinds County Election Commissioner, District 4',
    );
    const commission = electionsOf(run, commissioner.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, commission?.source_key ?? '').map((t) => t.fee_cents)).toEqual([0]);
    // The 2023 Candidate Qualifying Guide's qualifications, each office's own rows.
    const coroner = officeByTitle(ISSAQUENA_COUNTY, 'Issaquena County Coroner');
    expect(coroner.eligibility?.map((e) => [e.kind, e.value])).toEqual(
      expect.arrayContaining([
        ['min_age', '21'],
        ['other', 'high school diploma or its equivalent'],
      ]),
    );
    const surveyor = officeByTitle(JACKSON_COUNTY, 'Jackson County Surveyor');
    expect(surveyor.eligibility?.map((e) => [e.kind, e.value])).toEqual(
      expect.arrayContaining([['other', 'registered land surveyor']]),
    );
  });

  it("the sheriff's salary follows the county's population", () => {
    // 25-3-25(1)(a) for more than 100,000, (e) for not more than 12,500; no other county officer's
    // pay is computed.
    expect(officeByTitle(HINDS_COUNTY, 'Hinds County Sheriff').pay_annual_cents).toBe(10_400_000);
    expect(officeByTitle(JACKSON_COUNTY, 'Jackson County Sheriff').pay_annual_cents).toBe(
      10_400_000,
    );
    expect(officeByTitle(ISSAQUENA_COUNTY, 'Issaquena County Sheriff').pay_annual_cents).toBe(
      8_000_000,
    );
    for (const key of COUNTIES) {
      const others = officesOf(run, key).filter((o) => o.office_type_id !== 'sheriff');
      expect(
        others.map((o) => o.pay_annual_cents),
        key,
      ).toEqual(others.map(() => null));
    }
  });

  it('no county takes a placeholder office', () => {
    for (const key of COUNTIES) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });
});

// The statute pass (D-942): the merged template, data/templates/ms/, expanded with the registered
// module over the same saved county units. Every expected power, relevance, URL and rule below is
// written by hand from the cited sections, read in the Legislature's own printings of them and in
// the Secretary of State's print of the Constitution.
const MERGED = join(repoRoot(), 'data', 'templates', 'ms');
const BILLS = 'https://billstatus.ls.state.ms.us/documents/';
const CONSTITUTION =
  'https://www.sos.ms.gov/sites/default/files/publications/Mississippi_Constitution.pdf';

type PowerRow = readonly [string, number, string];

/** The board of supervisors' powers, each from the section that grants it. */
const BOARD: readonly PowerRow[] = [
  ['zoning-land-use', 3, `${BILLS}2022/html/SB/2001-2099/SB2095SG.htm`],
  ['building-energy-codes', 2, `${BILLS}2022/html/HB/1100-1199/HB1163SG.htm`],
  ['tax-abatements', 3, `${BILLS}2026/html/SB/3100-3199/SB3116SG.htm`],
  ['police-jail-budget', 3, `${BILLS}2026/html/HB/0200-0299/HB0274IN.htm`],
  ['local-transport-funding', 2, CONSTITUTION],
  ['property-tax-levy', 2, `${BILLS}2022/html/SB/2400-2499/SB2409IN.htm`],
  ['assessment-appeals', 2, `${BILLS}2020/html/HB/1200-1299/HB1227PS.htm`],
];
/** 23-15-153(1) and 23-15-231: every county election commissioner's powers. */
const COMMISSIONER: readonly PowerRow[] = [
  ['election-administration', 2, `${BILLS}2025/html/SB/2600-2699/SB2657SG.htm`],
  ['poll-worker-appointments', 3, `${BILLS}2026/html/HB/0600-0699/HB0630SG.htm`],
];

describe('Mississippi statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: msRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntry(key: string): OfficeEntry {
    const county = merged.template.template.government_types.find((t) => t.key === 'county');
    const entry = county?.offices.find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function sorted(rows: readonly PowerRow[]): PowerRow[] {
    return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    const cases: readonly (readonly [string, string, string, readonly PowerRow[]])[] = [
      [
        HINDS_COUNTY,
        'Hinds County Board of Supervisors, District 1',
        'board-of-supervisors',
        BOARD,
      ],
      [
        ISSAQUENA_COUNTY,
        'Issaquena County Board of Supervisors, District 5',
        'board-of-supervisors',
        BOARD,
      ],
      [
        ISSAQUENA_COUNTY,
        'Issaquena County Sheriff',
        'sheriff',
        [['jail-and-patrol', 3, `${BILLS}2003/html/HB/0100-0199/HB0150IN.htm`]],
      ],
      [
        JACKSON_COUNTY,
        'Jackson County Tax Assessor',
        'tax-assessor',
        [['property-assessment', 2, `${BILLS}2025/html/HB/1800-1899/HB1878SG.htm`]],
      ],
      [
        HINDS_COUNTY,
        'Hinds County Election Commissioner, District 4',
        'election-commissioner-district-4',
        COMMISSIONER,
      ],
      [
        JACKSON_COUNTY,
        'Jackson County Election Commissioner, District 1',
        'election-commissioner-district-1',
        COMMISSIONER,
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      const rows = powerRows(jurisdiction, title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(sorted(expected));
      // Each row carries its entry's own quote, never a national default's empty one.
      const quotes = new Map(countyEntry(key).powers.map((p) => [p.power, p.quote]));
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
      }
    }
    // Two quotes as the Legislature prints the sections.
    expect(powerRows(ISSAQUENA_COUNTY, 'Issaquena County Sheriff')[0]?.quote).toBe(
      'The sheriff shall have charge of the courthouse and jail of his county, of the premises belonging thereto, and of the prisoners in said jail.',
    );
    const polls = powerRows(HINDS_COUNTY, 'Hinds County Election Commissioner, District 4').find(
      (p) => p.power_id === 'poll-worker-appointments',
    );
    expect(polls?.quote).toBe(
      'Before every election, the election commissioners shall appoint three (3) persons for each voting precinct to be poll managers, one (1) of whom shall be designated by the election commissioners as election bailiff.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The chancery clerk acts as county auditor under Miss. Code Ann. § 19-17-17.
    expect(countyEntry('chancery-clerk').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-fund-investment', 1],
    ]);
    expect(
      powerRows(HINDS_COUNTY, 'Hinds County Chancery Clerk').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([['public-fund-investment', 1, `${BILLS}2022/html/SB/2900-2999/SB2913IN.htm`]]);
    // The board's entry replaces the county-commission defaults: those no section read grants
    // (local-wage-labor-standards, public-health-programs, public-employee-bargaining) are gone,
    // and every row left has its quote and source.
    const board = powerRows(JACKSON_COUNTY, 'Jackson County Board of Supervisors, District 2');
    const ids = board.map((p) => p.power_id);
    for (const dropped of [
      'local-wage-labor-standards',
      'public-health-programs',
      'public-employee-bargaining',
    ]) {
      expect(ids).not.toContain(dropped);
    }
    expect(board.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
    // The county-clerk default election-rules-enforcement (statewide rules) is not carried by the
    // election commissioners, and the assessor's default relevance 3 gives way to the statute's 2.
    expect(
      powerRows(ISSAQUENA_COUNTY, 'Issaquena County Election Commissioner, District 3').map(
        (p) => p.power_id,
      ),
    ).toEqual(['election-administration', 'poll-worker-appointments']);
    expect(
      powerRows(HINDS_COUNTY, 'Hinds County Tax Assessor').map((p) => [p.power_id, p.relevance]),
    ).toEqual([['property-assessment', 2]]);
  });

  it('terms start as the law says', () => {
    // 23-15-213(1): "whose terms of office shall commence on the first Monday of January following
    // their election".
    const firstMondayOfJanuaryNextYear = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    for (let n = 1; n <= 5; n++) {
      const rule = countyEntry(`election-commissioner-district-${String(n)}`).term_start;
      expect(rule?.value, String(n)).toEqual(firstMondayOfJanuaryNextYear);
      expect([rule?.source_url, rule?.citation], String(n)).toEqual([
        `${BILLS}2024/html/SB/2100-2199/SB2144SG.htm`,
        'Miss. Code Ann. § 23-15-213(1)',
      ]);
    }
    // A District 2 commissioner elected on 2027-11-02 takes office on Monday, 3 January 2028.
    const rule = countyEntry('election-commissioner-district-2').term_start;
    expect(rule === null ? null : termStartDate(rule.value, 2027)).toBe('2028-01-03');
    // Miss. Code Ann. § 25-1-5 (MSU Extension P3221): sheriff starts on the first Monday of January.
    expect(countyEntry('sheriff').term_start?.value).toEqual(firstMondayOfJanuaryNextYear);
    expect(countyEntry('sheriff').term_start?.citation).toBe('Miss. Code Ann. § 25-1-5');
    // The other county officers remain null until § 25-1-5 is grounded directly from the code.
    for (const key of ['board-of-supervisors', 'tax-assessor', 'chancery-clerk']) {
      expect(countyEntry(key).term_start, key).toBeNull();
    }
  });
});
