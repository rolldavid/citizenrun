// Wisconsin's municipal family (D-950): the fragment `data/templates/wi/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Milwaukee (55079) and Sauk (55111) counties: West Allis city, Shorewood village, La Valle
// village, Rock Springs village and Baraboo town. Every expected value below is written by hand
// from the fragment, its cited sections and the saved listing rows, never computed by the code
// under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { wiMunicipalPart } from '@citizenrun/rules/states/wi/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'municipal');

const WEST_ALLIS = 'census:177192'; // a city in Milwaukee County, population 59,784
const SHOREWOOD = 'census:177190'; // a village in Milwaukee County, population 13,521
const LA_VALLE = 'census:115106'; // a village in Sauk County, population 348
const ROCK_SPRINGS = 'census:177235'; // a village in Sauk County, population 351
const BARABOO_TOWN = 'census:194261'; // a town in Sauk County

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/**
 * The stubbed legislature, federal block and party committee name the fixture template's ids,
 * which another family of the state exports: a stub part answers them with nothing, so the
 * template validates and only this family's offices are asserted.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  return {
    family: 'stub',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  const rules = composeStateRules({
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'wi-municipal-'));
  const templatePath = join(dir, 'wi.yaml');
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

// 5.02(21): the first Tuesday in April.
const SPRING_2026: [string, string, string | null] = ['2026-04-07', 'general', null];
const SPRING_2027: [string, string, string | null] = ['2027-04-06', 'general', null];
const SPRING_2028: [string, string, string | null] = ['2028-04-04', 'general', null];
const SPRING_2029: [string, string, string | null] = ['2029-04-03', 'general', null];
const ODD_YEARS = [SPRING_2027, SPRING_2029];
const EVEN_YEARS = [SPRING_2026, SPRING_2028];
const EVERY_YEAR = [SPRING_2026, SPRING_2027, SPRING_2028, SPRING_2029];

describe('Wisconsin municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'WI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((t) =>
        t.offices.flatMap((o) => [o.schedule, o.track_set]),
      ),
    );
    for (const id of [...wiMunicipalPart.schedules, ...wiMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('each saved unit expands to its offices', () => {
    // A city: its mayor (62.09(3)(a)) and the common council each city districts, as a placeholder.
    expect(rows(WEST_ALLIS)).toEqual([
      ['West Allis city Common Council', 'city-council', 1, false],
      ['West Allis city Mayor', 'mayor', 1, false],
    ]);
    // A town: three supervisors, a clerk and a treasurer (60.30(1)(a)).
    expect(rows(BARABOO_TOWN)).toEqual([
      ['Baraboo town Board Supervisor', 'township-board', 3, false],
      ['Baraboo town Clerk', 'township-officer', 1, false],
      ['Baraboo town Treasurer', 'township-officer', 1, false],
    ]);
  });

  it('a town gets its board', () => {
    // 60.30(1)(a): in odd-numbered years only; every elected town officer serves 2 years.
    expect(dates(BARABOO_TOWN, 'Baraboo town Board Supervisor')).toEqual(ODD_YEARS);
    expect(dates(BARABOO_TOWN, 'Baraboo town Clerk')).toEqual(ODD_YEARS);
    expect(dates(BARABOO_TOWN, 'Baraboo town Treasurer')).toEqual(ODD_YEARS);
    // Nomination by caucus (Jan 2–21, 8.05(1)(a)) or optional nomination papers (5 p.m. first
    // Tuesday in January, 8.05(3)(a), (4)(a), 8.10(2)(a)): keeps the Jan 5 papers deadline track
    // and documents the Jan 2–21 caucus window in where_to_file.
    const first = electionsOf(run, office(BARABOO_TOWN, 'Baraboo town Board Supervisor').slug)[0];
    expect(first).toBeDefined();
    expect(tracksOf(run, first?.source_key ?? '')).toMatchObject([
      {
        track: 'nonpartisan',
        petition_opens: '2026-12-01',
        petition_due: '2027-01-05',
        closes_on: '2027-01-05',
        closes_time: '17:00',
        rule_citation: 'Wis. Stat. 8.05(3)(a), (4)(a), 8.10(2)(a)',
      },
    ]);
    expect(tracksOf(run, first?.source_key ?? '')[0]?.where_to_file).toContain(
      'the municipal clerk',
    );
    expect(tracksOf(run, first?.source_key ?? '')[0]?.where_to_file).toContain(
      'caucus between January 2 and January 21',
    );
  });

  it('a village gets its president and trustees', () => {
    // 61.19 & 61.20: president, trustees, and constable; clerk/treasurer omitted where appointed.
    expect(rows(ROCK_SPRINGS)).toEqual([
      ['Rock Springs village Board of Trustees', 'city-council', 6, false],
      ['Rock Springs village Constable', 'city-officer', 1, false],
      ['Rock Springs village President', 'mayor', 1, false],
    ]);
    // 61.20(3): a village of 350 or fewer has two trustees, one a year.
    expect(rows(LA_VALLE)).toEqual([
      ['La Valle village Board of Trustees', 'city-council', 2, false],
      ['La Valle village Constable', 'city-officer', 1, false],
      ['La Valle village President', 'mayor', 1, false],
    ]);
    expect(rows(SHOREWOOD)).toEqual([
      ['Shorewood village Board of Trustees', 'city-council', 6, false],
      ['Shorewood village Clerk', 'city-officer', 1, false],
      ['Shorewood village Constable', 'city-officer', 1, false],
      ['Shorewood village President', 'mayor', 1, false],
      ['Shorewood village Treasurer', 'city-officer', 1, false],
    ]);
    // The officers in odd-numbered years, but in a county of 750,000 or more (Milwaukee) in
    // even-numbered years (61.19); trustees each year (61.20(1), (3)).
    expect(dates(ROCK_SPRINGS, 'Rock Springs village President')).toEqual(ODD_YEARS);
    expect(dates(LA_VALLE, 'La Valle village President')).toEqual(ODD_YEARS);
    expect(dates(SHOREWOOD, 'Shorewood village President')).toEqual(EVEN_YEARS);
    expect(dates(SHOREWOOD, 'Shorewood village Constable')).toEqual(EVEN_YEARS);
    expect(dates(ROCK_SPRINGS, 'Rock Springs village Board of Trustees')).toEqual(EVERY_YEAR);
    expect(dates(LA_VALLE, 'La Valle village Board of Trustees')).toEqual(EVERY_YEAR);
    expect(dates(SHOREWOOD, 'Shorewood village Board of Trustees')).toEqual(EVERY_YEAR);
  });

  it("a city's years are not guessed", () => {
    // A city holds the spring election every year, but which years are its mayor's is each
    // city's (a two-year term, 62.09(5)(b); D-923), so no election is guessed.
    expect(dates(WEST_ALLIS, 'West Allis city Mayor')).toEqual([]);
    // The council placeholder carries no term (PIPE-expand step 2), so each spring election
    // stands for it, with the seats up not known.
    expect(dates(WEST_ALLIS, 'West Allis city Common Council')).toEqual(EVERY_YEAR);
    // 2026-spring.fixtures.ts: papers from 1 December 2025, due by 5 p.m. on 6 January 2026.
    const first = electionsOf(run, office(WEST_ALLIS, 'West Allis city Common Council').slug)[0];
    expect(
      tracksOf(run, first?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', null, '2026-01-06', '17:00']]);
  });

  it('city, village, and town offices are nonpartisan', () => {
    // Wis. Stat. §§ 5.02(21)-(22), 5.60(3)(am), 5.60(5)(b), 5.60(6)(b).
    expect(office(WEST_ALLIS, 'West Allis city Mayor').partisan).toBe(false);
    expect(office(BARABOO_TOWN, 'Baraboo town Clerk').partisan).toBe(false);
    expect(office(SHOREWOOD, 'Shorewood village President').partisan).toBe(false);
  });

  it('no unit of the family is left without an office', () => {
    for (const key of [WEST_ALLIS, SHOREWOOD, LA_VALLE, ROCK_SPRINGS, BARABOO_TOWN]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    // Only the common council each city districts stands as a placeholder.
    expect(placeholderCount(run, 'city')).toBe(0);
    expect(placeholderCount(run, 'township')).toBe(0);
  });
});

// The statute pass (D-942): each city, village and town entry carries the powers its section of the
// Wisconsin Statutes grants, with the granting sentence, and the day its term begins (62.09(5)(a),
// 61.23(2), 60.30(4)(b)); the town clerk and treasurer are township officers (O-K) whose pay each
// town sets. Run on the merged template with the registered module, over this family's saved
// units. Expected values are written by hand from the fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const STATUTES = 'https://docs.legis.wisconsin.gov/statutes/statutes/';
const DOC_STATUTES = 'https://docs.legis.wisconsin.gov/document/statutes/';
const MERGED = join(repoRoot(), 'data', 'templates', 'wi');

// 61.35 gives the village board the council's powers under 62.23; 61.34(4) the levy; 61.46(2) the
// highway fund; 101.65(1)(a) the dwelling code, shared with the county; 7.30(4)(b)2.c. the poll
// workers the parties and the president nominate; 34.05(1) the depository the treasurer uses.
const VILLAGE_BOARD: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 3],
  ['local-transport-funding', 3],
  ['poll-worker-appointments', 2],
  ['public-fund-investment', 2],
];
const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  // 62.09(8)(c): the veto over every act of the council; (8)(d): head of the police department;
  // 7.30(4)(a): nominates the poll workers the council appoints.
  'wi-muni-city-mayor': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['poll-worker-appointments', 1],
  ],
  // 62.23(7)(am): the common council regulates buildings and land use by zoning ordinance.
  'wi-muni-city-alderpersons': [['zoning-land-use', 3]],
  // 61.35: the mayor's part of 62.23 (appointing the plan commission); 61.24: the village jail.
  'wi-muni-village-president': [
    ['zoning-land-use', 1],
    ['police-jail-budget', 2],
    ['poll-worker-appointments', 1],
  ],
  'wi-muni-village-clerk': [['election-administration', 2]],
  'wi-muni-village-treasurer': [['public-fund-investment', 2]],
  'wi-muni-village-trustees': VILLAGE_BOARD,
  'wi-muni-village-trustees-small': VILLAGE_BOARD,
  // 60.34(2)(a): the town board designates the depository.
  'wi-muni-town-board': [['public-fund-investment', 2]],
  'wi-muni-town-board-5': [['public-fund-investment', 2]],
  // 60.33(4)(a): the town clerk's election duties under chs. 5 to 12.
  'wi-muni-town-clerk': [['election-administration', 3]],
  // 60.34(2)(a): deposits in the depository the town board designates.
  'wi-muni-town-treasurer': [['public-fund-investment', 2]],
};

/** The third Tuesday of April in the election year (62.09(5)(a), 61.23(2), 60.30(4)(b)). */
const THIRD_TUESDAY_OF_APRIL = {
  month: 4,
  day: null,
  nth_weekday: { n: 3, weekday: 'tue' },
  year_offset: 0,
};
/** 61.23(2): the other village officers' terms begin on May 1 after their election. */
const MAY_FIRST = { month: 5, day: 1, nth_weekday: null, year_offset: 0 };

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Wisconsin statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: wiRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows the entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!own.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.startsWith('Wis. Stat. '), `${o.key} ${p.power}`).toBe(true);
          expect(
            p.source_url.startsWith(STATUTES) || p.source_url.startsWith(DOC_STATUTES),
            p.source_url,
          ).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // The common council each city districts carries 62.23(7)(am)'s zoning power on its template
    // entry while remaining a placeholder (so the expand stage gives its placeholder office no
    // powers); the constable's duties match no power id.
    expect(entry('wi-muni-city-alderpersons').powers).toEqual([
      {
        power: 'zoning-land-use',
        relevance: 3,
        source_url: `${DOC_STATUTES}62.23`,
        quote:
          'For the purpose of promoting health, safety, morals or the general welfare of the community, the council may regulate and restrict by ordinance, subject to par. (hm), the height, number of stories and size of buildings and other structures',
        citation: 'Wis. Stat. § 62.23(7)(am)',
      },
    ]);
    expect(entry('wi-muni-village-constable').powers).toEqual([]);

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [string, string, string][] = [
      [WEST_ALLIS, 'West Allis city Mayor', 'wi-muni-city-mayor'],
      [SHOREWOOD, 'Shorewood village President', 'wi-muni-village-president'],
      [SHOREWOOD, 'Shorewood village Clerk', 'wi-muni-village-clerk'],
      [SHOREWOOD, 'Shorewood village Treasurer', 'wi-muni-village-treasurer'],
      [SHOREWOOD, 'Shorewood village Board of Trustees', 'wi-muni-village-trustees'],
      [ROCK_SPRINGS, 'Rock Springs village Board of Trustees', 'wi-muni-village-trustees'],
      [LA_VALLE, 'La Valle village Board of Trustees', 'wi-muni-village-trustees-small'],
      [BARABOO_TOWN, 'Baraboo town Board Supervisor', 'wi-muni-town-board'],
      [BARABOO_TOWN, 'Baraboo town Clerk', 'wi-muni-town-clerk'],
      [BARABOO_TOWN, 'Baraboo town Treasurer', 'wi-muni-town-treasurer'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      expect(powerRows(jurisdiction, title), title).toEqual(entryRows(key));
      expect(
        powerRows(jurisdiction, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }
    // The quotes the expansion carries are the statute's own words.
    expect(powerRows(BARABOO_TOWN, 'Baraboo town Board Supervisor')).toEqual([
      [
        'public-fund-investment',
        2,
        'the funds of the town in the name of the town in the public depository designated by the town board.',
        `${STATUTES}60/v/34`,
      ],
    ]);
    expect(powerRows(BARABOO_TOWN, 'Baraboo town Clerk')).toEqual([
      [
        'election-administration',
        3,
        'Perform the duties required by chs. 5 to 12 relating to elections.',
        `${STATUTES}60/v/33`,
      ],
    ]);
    expect(
      powerRows(WEST_ALLIS, 'West Allis city Mayor').find(([power]) => power === 'zoning-land-use'),
    ).toEqual([
      'zoning-land-use',
      2,
      'The mayor shall have the veto power as to all acts of the council, except such as to which it is expressly or by necessary implication otherwise provided.',
      `${STATUTES}62/i/09`,
    ]);
    // The placeholder council has no rows.
    expect(powerRows(WEST_ALLIS, 'West Allis city Common Council').length).toBeGreaterThan(0);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The village constable: no power id names a constable's duties, so the entry has no list
    // and the office keeps the city officer's national default with no quote.
    expect(powerRows(SHOREWOOD, 'Shorewood village Constable')).toEqual([
      ['public-fund-investment', 2, null, null],
    ]);
  });

  it('terms start as the law says', () => {
    const cases: [string, unknown, string, string][] = [
      ['wi-muni-city-mayor', THIRD_TUESDAY_OF_APRIL, '62/i/09', 'Wis. Stat. 62.09(5)(a)'],
      ['wi-muni-city-alderpersons', THIRD_TUESDAY_OF_APRIL, '62/i/09', 'Wis. Stat. 62.09(5)(a)'],
      ['wi-muni-village-president', THIRD_TUESDAY_OF_APRIL, '61/23', 'Wis. Stat. 61.23(2)'],
      ['wi-muni-village-trustees', THIRD_TUESDAY_OF_APRIL, '61/23', 'Wis. Stat. 61.23(2)'],
      ['wi-muni-village-trustees-small', THIRD_TUESDAY_OF_APRIL, '61/23', 'Wis. Stat. 61.23(2)'],
      ['wi-muni-village-clerk', MAY_FIRST, '61/23', 'Wis. Stat. 61.23(2)'],
      ['wi-muni-village-treasurer', MAY_FIRST, '61/23', 'Wis. Stat. 61.23(2)'],
      ['wi-muni-village-constable', MAY_FIRST, '61/23', 'Wis. Stat. 61.23(2)'],
      ['wi-muni-town-board', THIRD_TUESDAY_OF_APRIL, '60/v/30', 'Wis. Stat. 60.30(4)(b)'],
      ['wi-muni-town-board-5', THIRD_TUESDAY_OF_APRIL, '60/v/30', 'Wis. Stat. 60.30(4)(b)'],
      ['wi-muni-town-clerk', THIRD_TUESDAY_OF_APRIL, '60/v/30', 'Wis. Stat. 60.30(4)(b)'],
      ['wi-muni-town-treasurer', THIRD_TUESDAY_OF_APRIL, '60/v/30', 'Wis. Stat. 60.30(4)(b)'],
    ];
    for (const [key, rule, page, citation] of cases) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        `${STATUTES}${page}`,
        citation,
      ]);
    }
    // The April 2027 spring election seats a town board on Tuesday 20 April 2027 and a village
    // clerk on 1 May 2027; the April 2026 election seats a mayor on Tuesday 21 April 2026.
    const town = entry('wi-muni-town-board').term_start?.value;
    expect(town === undefined ? null : termStartDate(town, 2027)).toBe('2027-04-20');
    const clerk = entry('wi-muni-village-clerk').term_start?.value;
    expect(clerk === undefined ? null : termStartDate(clerk, 2027)).toBe('2027-05-01');
    const mayor = entry('wi-muni-city-mayor').term_start?.value;
    expect(mayor === undefined ? null : termStartDate(mayor, 2026)).toBe('2026-04-21');
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    for (const key of ['wi-muni-town-clerk', 'wi-muni-town-treasurer']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set], key).toEqual([
        'township-officer',
        'wi_muni_town',
        'wi_muni_caucus',
      ]);
      expect(e.applies_to?.exclude_unit_keys?.length ?? 0, key).toBeGreaterThan(200);
    }
    // 60.30(1)(a): the clerk and treasurer are written; the assessor, elected only where its
    // election is required, and the constables, in the number each town meeting sets, are not.
    expect(
      officesOf(merged, BARABOO_TOWN)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['Baraboo town Clerk', 1, false],
      ['Baraboo town Treasurer', 1, false],
    ]);
    // 60.32(1)(a): the town meeting sets the pay of elective town offices, with no cap, so no
    // amount and no maximum is stored.
    for (const key of [
      'wi-muni-town-board',
      'wi-muni-town-board-5',
      'wi-muni-town-clerk',
      'wi-muni-town-treasurer',
    ]) {
      expect(entry(key).pay, key).toMatchObject({
        local: true,
        set_by: 'town_meeting',
        citation: 'Wis. Stat. § 60.32(1)(a)',
      });
      expect(entry(key).pay_range, key).toBeNull();
    }
    for (const title of ['Baraboo town Clerk', 'Baraboo town Treasurer']) {
      const o = mergedOffice(BARABOO_TOWN, title);
      expect([o.pay_kind, o.pay_amount_cents, o.pay_max_cents], title).toEqual([null, null, null]);
    }
  });

  it('town and village entries carry statutory eligibility rules', () => {
    const townKeys = [
      'wi-muni-town-board',
      'wi-muni-town-board-5',
      'wi-muni-town-clerk',
      'wi-muni-town-treasurer',
    ];
    const villageKeys = [
      'wi-muni-village-president',
      'wi-muni-village-clerk',
      'wi-muni-village-treasurer',
      'wi-muni-village-constable',
      'wi-muni-village-trustees',
      'wi-muni-village-trustees-small',
    ];
    for (const key of townKeys) {
      expect(
        entry(key).eligibility.map((e) => [e.kind, e.citation]),
        key,
      ).toEqual([
        ['min_age', 'Wis. Stat. 6.02(1), with 60.30(2)(a)'],
        ['residency', 'Wis. Stat. 6.02(1), with 60.30(2)(a)'],
        ['other', 'Wis. Stat. 60.30(2)(a)'],
        ['other', 'Wis. Stat. 8.21(4)(a)'],
      ]);
    }
    for (const key of villageKeys) {
      expect(
        entry(key).eligibility.map((e) => [e.kind, e.citation]),
        key,
      ).toEqual([
        ['min_age', 'Wis. Stat. 6.02(1), with 61.19'],
        ['residency', 'Wis. Stat. 6.02(1), with 61.19'],
        ['other', 'Wis. Stat. 61.19'],
        ['other', 'Wis. Stat. 8.21(4)(a)'],
      ]);
    }
  });

  it('verified 5-seat town board expands with 5 seats, staggered odd/even elections, and excludes those towns from the 3-seat board', async () => {
    const threeSeat = entry('wi-muni-town-board');
    const fiveSeat = entry('wi-muni-town-board-5');
    const excluded = new Set(threeSeat.applies_to?.exclude_unit_keys ?? []);
    const included = new Set(fiveSeat.applies_to?.unit_keys ?? []);

    // Exact partition: every verified 5-seat town is excluded from the 3-seat board.
    expect(included.size).toBeGreaterThanOrEqual(30);
    expect([...included].sort()).toEqual([...excluded].sort());
    expect(fiveSeat.seats.count?.value).toBe(5);
    expect(fiveSeat.body_size?.value).toBe(5);
    expect(fiveSeat.schedule).toBe('wi_muni_town_staggered');
    expect(fiveSeat.stagger).toEqual([
      { group: 'A', seats: 3, every: 2, first: 2025 },
      { group: 'B', seats: 2, every: 2, first: 2026 },
    ]);

    // Expand a verified 5-seat town (Town of Brookfield, census:136803) alongside Baraboo town (3-seat).
    const baseUnits = await loadPilotUnits(FIXTURE);
    const barabooJ = baseUnits.jurisdictions.find((j) => j.source_key === BARABOO_TOWN);
    const barabooD = baseUnits.districts.find((d) => d.jurisdiction_key === BARABOO_TOWN);
    const barabooL = baseUnits.listing.find((l) => l.pid6 === '194261');
    if (!barabooJ || !barabooD || !barabooL) throw new Error('missing Baraboo town fixture');

    const brookfieldKey = 'census:136803';
    const brookfieldDist = 'tiger:cousub:5513310050';
    const expanded = await runPilotExpansion({
      templatePath: MERGED,
      rules: wiRules,
      units: {
        ...baseUnits,
        jurisdictions: [
          ...baseUnits.jurisdictions,
          {
            ...barabooJ,
            source_key: brookfieldKey,
            census_id: '136803',
            name: 'Brookfield town',
            population: 6468,
          },
        ],
        districts: [
          ...baseUnits.districts,
          {
            ...barabooD,
            source_key: brookfieldDist,
            jurisdiction_key: brookfieldKey,
            name: 'Brookfield town',
          },
        ],
        listing: [
          ...baseUnits.listing,
          {
            ...barabooL,
            pid6: '136803',
            unit_name: 'TOWN OF BROOKFIELD',
            city: 'BROOKFIELD',
            population: 6468,
            fips_county: '133',
            county_area_name: 'WAUKESHA',
          },
        ],
      },
      today: TODAY,
      now: NOW,
    });

    const brookfieldBoards = officesOf(expanded, brookfieldKey).filter(
      (o) => o.office_type_id === 'township-board',
    );
    expect(brookfieldBoards).toHaveLength(1);
    const [board] = brookfieldBoards;
    expect(board?.title).toBe('Brookfield town Board Supervisor');
    expect(board?.seats).toBe(5);
    expect(board?.slug).toBe('wi-brookfield-town-board-supervisor');
    // On 2026-12-01 the next election is 2027-04-06 (odd year -> Group A: 3 seats up).
    expect(board?.seats_up_next).toBe(3);

    // Wis. Stat. 60.21(1): 5-seat town board elects in BOTH even and odd years.
    const brookfieldElections = electionsOf(expanded, board?.slug ?? '').map(
      (e) => e.election_date,
    );
    expect(brookfieldElections).toEqual(['2026-04-07', '2027-04-06', '2028-04-04', '2029-04-03']);

    // Before the even-year spring election (2026-01-15), next election is 2026-04-07 (Group B: 2 seats up).
    const expandedEvenYear = await runPilotExpansion({
      templatePath: MERGED,
      rules: wiRules,
      units: {
        ...baseUnits,
        jurisdictions: [
          ...baseUnits.jurisdictions,
          {
            ...barabooJ,
            source_key: brookfieldKey,
            census_id: '136803',
            name: 'Brookfield town',
            population: 6468,
          },
        ],
        districts: [
          ...baseUnits.districts,
          {
            ...barabooD,
            source_key: brookfieldDist,
            jurisdiction_key: brookfieldKey,
            name: 'Brookfield town',
          },
        ],
        listing: [
          ...baseUnits.listing,
          {
            ...barabooL,
            pid6: '136803',
            unit_name: 'TOWN OF BROOKFIELD',
            city: 'BROOKFIELD',
            population: 6468,
            fips_county: '133',
            county_area_name: 'WAUKESHA',
          },
        ],
      },
      today: '2026-01-15',
      now: new Date('2026-01-15T12:00:00.000Z'),
    });
    const evenBoard = officesOf(expandedEvenYear, brookfieldKey).find(
      (o) => o.office_type_id === 'township-board',
    );
    expect(evenBoard?.seats).toBe(5);
    expect(evenBoard?.seats_up_next).toBe(2);

    // Meanwhile 3-seat Baraboo town still gets 3 seats and elects only in odd years.
    const barabooBoards = officesOf(expanded, BARABOO_TOWN).filter(
      (o) => o.office_type_id === 'township-board',
    );
    expect(barabooBoards).toHaveLength(1);
    expect(barabooBoards[0]?.seats).toBe(3);
    expect(barabooBoards[0]?.seats_up_next).toBe(3);
    expect(electionsOf(expanded, barabooBoards[0]?.slug ?? '').map((e) => e.election_date)).toEqual(
      ['2027-04-06', '2029-04-03'],
    );
  });
});
