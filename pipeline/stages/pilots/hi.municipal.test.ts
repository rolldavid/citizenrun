// Hawaii's municipal family (D-950): the fragment `data/templates/hi/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over the saved unit of the City
// and County of Honolulu (county 15003), the state's one municipal government. Every expected value
// below is written by hand from the fragment, its cited sections and the saved listing row, never
// computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { hiRules } from '@citizenrun/rules/states/hi';
import { hiMunicipalPart } from '@citizenrun/rules/states/hi/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'hi', 'municipal');

const HONOLULU = 'census:183701'; // City and County of Honolulu, UNIT_TYPE 2 - MUNICIPAL

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

const NEIGHBORHOOD_BOARDS: readonly (readonly [number, string, number])[] = [
  [1, 'Hawaii Kai', 15],
  [2, 'Kuliouou-Kalani Iki', 17],
  [3, 'Waialae-Kahala', 10],
  [4, 'Kaimuki', 11],
  [5, 'Diamond Head/Kapahulu/St. Louis Heights', 15],
  [6, 'Palolo', 13],
  [7, 'Manoa', 17],
  [8, 'McCully-Moiliili', 13],
  [9, 'Waikiki', 17],
  [10, 'Makiki/Lower Punchbowl/Tantalus', 17],
  [11, 'Ala Moana/Kakaako', 11],
  [12, 'Nuuanu/Punchbowl', 15],
  [13, 'Downtown', 9],
  [14, 'Liliha/Puunui/Alewa/Kamehameha Heights', 13],
  [15, 'Kalihi-Palama', 13],
  [16, 'Kalihi Valley', 9],
  [18, 'Aliamanu/Salt Lake/Foster Village', 9],
  [20, 'Aiea', 15],
  [21, 'Pearl City', 11],
  [22, 'Waipahu', 19],
  [23, 'Ewa', 11],
  [24, 'Waianae Coast', 9],
  [25, 'Mililani/Waipio/Melemanu', 23],
  [26, 'Wahiawa-Whitmore Village', 9],
  [27, 'North Shore', 15],
  [28, 'Koolauloa', 11],
  [29, 'Kahaluu', 15],
  [30, 'Kaneohe', 17],
  [31, 'Kailua', 19],
  [32, 'Waimanalo', 13],
  [34, 'Makakilo/Kapolei/Honokai Hale', 9],
  [35, 'Mililani Mauka/Launani Valley', 9],
  [36, 'Nanakuli/Maili', 9],
];

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_SCHEDULES = [
  'hi_county_general',
  'hi_local_odd',
  'hi_state_general',
  'hi_state_primary',
];
const STUB_TRACK_SETS = ['hi_partisan', 'hi_nonpartisan', 'hi_party'];
const stubPart: StateRulesPart = {
  family: 'stub',
  schedules: STUB_SCHEDULES,
  trackSets: STUB_TRACK_SETS,
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules = composeStateRules({
  state: 'HI',
  holidays: (year) => ({ state: 'HI', year, holidays: federalHolidays(year) }),
  parts: [stubPart, hiMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'hi-municipal-'));
  const templatePath = join(dir, 'hi.yaml');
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

function office(title: string) {
  const found = officesOf(run, HONOLULU).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(title: string): [string, string, string | null][] {
  return electionsOf(run, office(title).slug).map((e) => [e.election_date, e.kind, e.party]);
}

const council = (roman: string) => `Honolulu City Council Member, District ${roman}`;
const MAYOR = 'Mayor of the City and County of Honolulu';
const neighborhoodTitle = (num: number, name: string) =>
  `${name} Neighborhood Board No. ${String(num)} Member`;
const NB1 = neighborhoodTitle(1, 'Hawaii Kai');

describe('Hawaii municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'HI' },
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
      [...hiMunicipalPart.schedules, ...hiMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality type only', () => {
    // Hawaii's one municipal unit is the City and County of Honolulu (Charter § 1-102); the state
    // has no township government.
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
          'honolulu-mayor',
          ...ROMAN.map((r) => `honolulu-council-district-${r.toLowerCase()}`),
          ...NEIGHBORHOOD_BOARDS.map(([num]) => `honolulu-neighborhood-board-${String(num)}`),
        ],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The mayor (Charter § 5-101), one councilmember from each of the nine districts I to IX
    // (§ 3-102, § 3-103(6)), and all 33 real Honolulu neighborhood boards (438 seats total).
    expect(rows(HONOLULU)).toEqual(
      [
        [MAYOR, 'mayor', 1, false] as Row,
        ...ROMAN.map((r): Row => [council(r), 'city-council', 1, false]),
        ...NEIGHBORHOOD_BOARDS.map(([num, name, seats]): Row => [
          neighborhoodTitle(num, name),
          'city-officer',
          seats,
          false,
        ]),
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    for (const r of ROMAN) {
      expect(office(council(r)).district_key).toBe(
        `parent_fallback:${HONOLULU}:district-${r.toLowerCase()}`,
      );
      expect(office(council(r)).term_years).toBe(4);
      expect(office(council(r)).partisan).toBe(false);
    }
    expect(office(MAYOR).term_years).toBe(4);
    expect(office(MAYOR).term_limit_terms).toBe(2);
    expect(office(MAYOR).partisan).toBe(false);
  });

  it('all 33 Honolulu neighborhood boards are real non-placeholder offices totaling 438 seats', () => {
    const nbOffices = officesOf(run, HONOLULU).filter((o) => o.office_type_id === 'city-officer');
    expect(nbOffices).toHaveLength(33);
    expect(nbOffices.reduce((sum, o) => sum + o.seats, 0)).toBe(438);
    expect(nbOffices.every((o) => !o.placeholder)).toBe(true);
    expect(nbOffices.every((o) => o.term_years === 2 && o.partisan === false)).toBe(true);
    expect(officesOf(run, HONOLULU).filter((o) => o.placeholder)).toEqual([]);
    const nb1 = office(NB1);
    expect([nb1.placeholder, nb1.seats, nb1.body_size]).toEqual([false, 15, 15]);
    expect(nb1.district_key).toBe(office(MAYOR).district_key);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before today (2025-11-02) to 1,095 days after it (2029-12-06).
    // Districts II, IV, VI and VIII: 2026 (the first special election with the primary of August 8
    // and the second with the general of November 3).
    for (const r of ['II', 'IV', 'VI', 'VIII']) {
      expect(dates(council(r)), r).toEqual([
        ['2026-08-08', 'primary', null],
        ['2026-11-03', 'general', null],
        ['2030-08-10', 'primary', null],
        ['2030-11-05', 'general', null],
      ]);
    }
    // Districts I, III, V, VII and IX and the mayor: 2028 (August 12 and November 7).
    for (const title of [MAYOR, ...['I', 'III', 'V', 'VII', 'IX'].map(council)]) {
      expect(dates(title), title).toEqual([
        ['2028-08-12', 'primary', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    // The neighborhood boards: the third Friday in May of odd years (2027-05-21, 2029-05-18),
    // with the 2027 candidate registration window open Dec 18, 2026 to Feb 19, 2027 (23:59 online).
    expect(dates(NB1)).toEqual([
      ['2027-05-21', 'general', null],
      ['2029-05-18', 'general', null],
    ]);
    const nb2027 = electionsOf(run, office(NB1).slug).find((e) => e.election_date === '2027-05-21');
    expect(
      tracksOf(run, nb2027?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.signatures,
      ]),
    ).toEqual([['nonpartisan', '2026-12-18', '2027-02-19', '23:59', 0, 0]]);
    // The 2026 nomination paper: from Monday February 2 (the first working day of February) to
    // 4:30 p.m. on Tuesday June 2 (HRS §§ 12-2.5, 12-6).
    const primary = electionsOf(run, office(council('II')).slug).find(
      (e) => e.election_date === '2026-08-08',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-02-02', '2026-06-02', '16:30']]);
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-942): the merged template, data/templates/hi/, expanded with the state's
// composed module over the same saved unit of Honolulu. Every expected power, relevance, URL and
// quote is written by hand from the Revised Charter, the Hawaii Revised Statutes and the
// Constitution as the fragment cites them.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'hi');
const CHARTER =
  'https://www.honolulu.gov/cor/wp-content/uploads/sites/17/2025/09/Charter-FINAL-9-11-25.pdf';
const HRS = 'https://data.capitol.hawaii.gov/hrscurrent/Vol02_Ch0046-0115';
const NEIGHBORHOOD_PLAN =
  'https://www.honolulu.gov/clerk/wp-content/uploads/sites/43/2024/04/2015-05_FINAL_Web.pdf';
const VETO =
  'Veto ordinances, resolutions authorizing proceedings in eminent domain and resolutions adopting or amending the general plan.';

type PowerRow = [power: string, relevance: number, sourceUrl: string | null, quote: string | null];

function byPower(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

const MAYOR_POWERS: PowerRow[] = [
  ['zoning-land-use', 2, CHARTER, VETO],
  ['rent-tenant-rules', 2, CHARTER, VETO],
  [
    'police-jail-budget',
    2,
    CHARTER,
    'If any bill appropriating money is presented to the mayor, the mayor may veto any item or items or portion or portions thereof by striking out or reducing the same.',
  ],
  [
    'public-employee-bargaining',
    2,
    `${HRS}/HRS0089/HRS_0089-0006.htm`,
    'For bargaining units (1), (2), (3), (4), (9), (10), (13), (14), and (15), the governor shall have six votes and the mayors, the chief justice, and the Hawaii health systems corporation board shall each have one vote if they have employees in the particular bargaining unit;',
  ],
  [
    'transit-service-fares',
    1,
    CHARTER,
    'The mayor will transmit the recommendations to council, with or without amendments.',
  ],
];

const COUNCIL_POWERS: PowerRow[] = [
  [
    'zoning-land-use',
    3,
    CHARTER,
    'The council shall, after public hearings, enact zoning ordinances which shall contain the necessary provisions to carry out the purpose of the general plan and development plans.',
  ],
  [
    'rent-tenant-rules',
    3,
    `${HRS}/HRS0046/HRS_0046-0001_0005.htm`,
    'Each county shall have the power to regulate the renting, subletting, and rental conditions of property for places of abode by ordinance;',
  ],
  [
    'building-energy-codes',
    2,
    `${HRS}/HRS0107/HRS_0107-0028.htm`,
    'The governing body of each county shall amend, adopt, and update the Hawaii state building codes as they apply within their respective jurisdiction, in accordance with section 46-1.5(13), without approval of the council.',
  ],
  [
    'property-tax-levy',
    2,
    'https://lrb.hawaii.gov/constitution/',
    'The taxing power shall be reserved to the State, except so much thereof as may be delegated by the legislature to the political subdivisions, and except that all functions, powers and duties relating to the taxation of real property shall be exercised exclusively by the counties, with the exception of the county of Kalawao.',
  ],
  [
    'police-jail-budget',
    2,
    CHARTER,
    'Upon the conclusion of the hearings, the council may add new items to, or delete or amend any item or items in, the proposed executive program and annual budget and proposed annual legislative budget.',
  ],
  [
    'public-employee-bargaining',
    2,
    `${HRS}/HRS0089/HRS_0089-0010.htm`,
    'The state legislature or the legislative bodies of the counties acting in concert, as the case may be, may approve or reject the cost items submitted to them, as a whole.',
  ],
  [
    'transit-service-fares',
    3,
    CHARTER,
    'After receiving the recommendations from the mayor, the council shall fix and adjust reasonable fares, fees, rates, tolls and other charges for the use of any and all modes of the multimodal municipal transportation system so that the revenues derived therefrom, in conjunction with any other revenues allocated to the multimodal municipal transportation system, shall be sufficient or as nearly sufficient as possible, to support the operations and maintenance of the multimodal municipal transportation system.',
  ],
  [
    'local-transport-funding',
    2,
    CHARTER,
    "The council shall, with or without amendments, approve the authority's appropriation requests.",
  ],
];

describe('Hawaii statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: hiRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, HONOLULU).filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function powerRows(title: string): PowerRow[] {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPower);
  }

  function entry(key: string) {
    const type = merged.template.template.government_types.find((t) => t.key === 'municipality');
    const found = type?.offices.find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  it('statute powers carry their quotes', () => {
    // The mayor (Charter §§ 3-203(2), 5-103(l), 6-1705(1); HRS § 89-6(d)(1)) and each of the nine
    // councilmembers (Charter §§ 6-1514, 6-1705(1), 9-104(2), 17-106; HRS §§ 46-1.5(20), 89-10(b),
    // 107-28(a); Haw. Const. art. VIII, § 3), in place of the defaults; the rows come sorted by
    // power id.
    expect(powerRows(MAYOR)).toEqual([...MAYOR_POWERS].sort(byPower));
    for (const r of ROMAN) {
      expect(powerRows(council(r)), r).toEqual([...COUNCIL_POWERS].sort(byPower));
    }
    // The template carries the same list, in the order written, with a citation on each row.
    expect(entry('honolulu-mayor').powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['zoning-land-use', 2, 'Revised Charter of Honolulu § 5-103(l)'],
      ['rent-tenant-rules', 2, 'Revised Charter of Honolulu § 5-103(l)'],
      ['police-jail-budget', 2, 'Revised Charter of Honolulu § 3-203(2)'],
      ['public-employee-bargaining', 2, 'HRS § 89-6(d)(1)'],
      ['transit-service-fares', 1, 'Revised Charter of Honolulu § 6-1705(1)'],
    ]);
    expect(entry('honolulu-council-district-v').powers.map((p) => [p.power, p.citation])).toEqual([
      ['zoning-land-use', 'Revised Charter of Honolulu § 6-1514'],
      ['rent-tenant-rules', 'HRS § 46-1.5(20)'],
      ['building-energy-codes', 'HRS § 107-28(a)'],
      ['property-tax-levy', 'Haw. Const. art. VIII, § 3'],
      ['police-jail-budget', 'Revised Charter of Honolulu § 9-104(2)'],
      ['public-employee-bargaining', 'HRS § 89-10(b)'],
      ['transit-service-fares', 'Revised Charter of Honolulu § 6-1705(1)'],
      ['local-transport-funding', 'Revised Charter of Honolulu § 17-106'],
    ]);
  });

  it('neighborhood boards carry their cited Neighborhood Plan powers', () => {
    expect(powerRows(NB1)).toEqual([
      [
        'local-transport-funding',
        1,
        NEIGHBORHOOD_PLAN,
        'Identify, prioritize, review, comment, and make recommendations concerning any government capital improvement proposal, plan, or project;',
      ],
      [
        'zoning-land-use',
        1,
        NEIGHBORHOOD_PLAN,
        'Initiate, review, comment, and make recommendations concerning any general plan, development and sustainable communities plan, zoning, planning, permitting, and other land use issues within the city;',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // Charter §§ 3-102 and 5-101: twelve o'clock meridian on January 2 following the election;
    // Neighborhood Plan § 2-14-102(a): July 1 of the odd-numbered year of the election.
    const january2 = { month: 1, day: 2, nth_weekday: null, year_offset: 1 };
    expect(entry('honolulu-mayor').term_start?.value).toEqual(january2);
    for (const r of ROMAN) {
      expect(entry(`honolulu-council-district-${r.toLowerCase()}`).term_start?.value, r).toEqual(
        january2,
      );
    }
    const boards = entry('honolulu-neighborhood-board-1').term_start;
    expect(boards?.value).toEqual({ month: 7, day: 1, nth_weekday: null, year_offset: 0 });
    expect([boards?.source_url, boards?.citation]).toEqual([
      NEIGHBORHOOD_PLAN,
      'Neighborhood Plan § 2-14-102(a)',
    ]);
    const mayorStart = entry('honolulu-mayor').term_start;
    expect(mayorStart === null ? null : termStartDate(mayorStart.value, 2028)).toBe('2029-01-02');
    expect(boards === null ? null : termStartDate(boards.value, 2027)).toBe('2027-07-01');
  });
});
