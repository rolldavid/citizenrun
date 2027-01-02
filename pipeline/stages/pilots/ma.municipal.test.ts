// Massachusetts's municipal family (D-950): the fragment `data/templates/ma/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Suffolk County (25025) and Nantucket County (25019): Boston city, Chelsea city and Nantucket town.
// Every expected value below is written by hand from the fragment, its cited sections and the
// capture's listing rows, never computed by the code under test. Only this family's offices (the
// city and town government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import { maMunicipalPart } from '@citizenrun/rules/states/ma/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BOSTON_CITY = 'census:128108'; // population 673,458
const CHELSEA_CITY = 'census:106075'; // population 40,245; its charter is not read
const NANTUCKET_TOWN = 'census:183915'; // population 14,670
const UNITS = [BOSTON_CITY, CHELSEA_CITY, NANTUCKET_TOWN];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ma_state_general', 'ma_state_primary'],
  trackSets: ['ma_partisan', 'ma_nonpartisan', 'ma_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ma-municipal-'));
  const templatePath = join(dir, 'ma.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'MA',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'MA', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, maMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, title).toBeDefined();
  return found;
}

describe('Massachusetts municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
    const named = fragment.template.government_types.flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))]).toEqual(maMunicipalPart.schedules);
    expect([...new Set(named.map((o) => o.track_set))]).toEqual(maMunicipalPart.trackSets);
  });

  it('each saved unit expands to its offices', () => {
    // Nantucket: the town clerk, treasurer and tree warden c. 41, § 1 elects (one each), the
    // moderator of c. 39, § 14, the select board's placeholder office ("Three or more
    // selectmen": no general-law count), and its elected planning board (unsized until board-size
    // rules apply its verified five-seat count).
    expect(rows(NANTUCKET_TOWN)).toEqual([
      ['Nantucket town Moderator', 'township-officer', 1, null, false],
      ['Nantucket town Planning Board', 'township-officer', 1, null, false],
      ['Nantucket town Select Board', 'township-board', 1, null, true],
      ['Nantucket town Town Clerk', 'township-officer', 1, null, false],
      ['Nantucket town Town Treasurer', 'township-officer', 1, null, false],
      ['Nantucket town Tree Warden', 'township-officer', 1, null, false],
    ]);
  });

  it('Boston takes its charter offices', () => {
    // Charter § 12: a mayor for four years; § 14 and St. 1982, c. 605: four councillors at large
    // and nine by district, each for two years. No council placeholder beside them.
    const district = (n: number): Row => [
      `Boston city City Council, District ${String(n)}`,
      'city-council',
      1,
      2,
      false,
    ];
    expect(rows(BOSTON_CITY)).toEqual([
      ['Boston city City Council, At Large', 'city-council', 4, 2, false],
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(district),
      ['Boston city Mayor', 'mayor', 1, 4, false],
    ]);
    const mayor = officeTitled(BOSTON_CITY, 'Boston city Mayor');
    // Charter § 32: no party or political designation on the ballot.
    expect(mayor?.partisan).toBe(false);
    const atLarge = officeTitled(BOSTON_CITY, 'Boston city City Council, At Large');
    expect(atLarge?.body_size).toBe(13);
  });

  it('an unread city gets a placeholder', () => {
    // Chelsea's charter is not read: the council's `placeholder: true` entry gives it one office of
    // the entry's type with one seat and no act-on value, and no step 3 placeholder beside it.
    expect(rows(CHELSEA_CITY)).toEqual([
      ['Chelsea city City Council', 'city-council', 1, null, true],
    ]);
    const council = officeTitled(CHELSEA_CITY, 'Chelsea city City Council');
    expect([council?.body_size, council?.partisan, council?.pay_annual_cents]).toEqual([
      null,
      false,
      null,
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // The select board (c. 41, § 1: "Three or more selectmen"): a town gets exactly one office of
    // the entry's type, a placeholder with one seat and no act-on value, beside its fixed officers,
    // none of which is a `township-board`.
    const town = officesOf(run, NANTUCKET_TOWN);
    const boards = town.filter((o) => o.office_type_id === 'township-board');
    expect(boards.map((o) => [o.title, o.placeholder, o.seats, o.body_size])).toEqual([
      ['Nantucket town Select Board', true, 1, null],
    ]);
    expect(town.filter((o) => o.placeholder).length).toBe(1);
    // A city with its own council entries (Boston) gets no council placeholder.
    expect(officesOf(run, BOSTON_CITY).some((o) => o.placeholder)).toBe(false);
  });

  it('a town takes its Chapter 41 officers', () => {
    const clerk = officeTitled(NANTUCKET_TOWN, 'Nantucket town Town Clerk');
    // c. 41, § 1: chosen "from its registered voters".
    expect((clerk?.eligibility ?? []).map((e) => e.kind)).toEqual(['registered_voter']);
    // c. 41, § 108: the town fixes its elected officers' pay each year, so the template states no
    // amount (`pay: { local: true }`) and the office carries none until a local source gives it.
    expect([clerk?.pay_kind, clerk?.pay_amount_cents, clerk?.term_years]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('elections follow the schedules', () => {
    // Each town's by-law sets its annual election (c. 39, § 9) and each city's charter its own:
    // no election is computed for any office of the family (D-330).
    for (const key of UNITS) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('no unit of the family is left without an office', () => {
    for (const key of UNITS) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });
});

// The statute pass (D-942): the city councils of the five charters read and the mayors of Boston
// and Worcester carry the powers the General Laws and the charters grant them, each with its
// granting sentence; the town clerk and treasurer carry their own; the tree warden and the
// moderator hold no power an id names. Boston's charter fixes the day its terms begin. Run on the
// merged template with the registered module, over this family's saved units. Expected values are
// written by hand from the fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const GENERAL_LAWS = 'https://malegislature.gov/Laws/GeneralLaws/PartI/';
const SPRINGFIELD_ACT = 'https://malegislature.gov/Laws/SessionLaws/Acts/2007/Chapter125';
const BOSTON_CHARTER =
  'https://www.boston.gov/sites/default/files/file/2025/07/City%20Charter%20PDF%20Update.pdf';
const WORCESTER_CHARTER = 'https://www.worcesterma.gov/city-clerk/document-center/city-charter.pdf';
const MERGED = join(repoRoot(), 'data', 'templates', 'ma');

// c. 40A, § 5 (zoning); c. 40, § 56 (the levy's classes); c. 40, § 59 (tax increment financing);
// the budget sentence (Boston charter § 48, Worcester charter § 5-2(b), c. 44, § 32); c. 150E, § 1
// (the council is the "legislative body" that funds a contract's cost items).
const BOSTON_COUNCIL: readonly PowerRow[] = [
  ['property-tax-levy', 2],
  ['tax-abatements', 2],
  ['police-jail-budget', 2],
  ['public-employee-bargaining', 2],
];
const OTHER_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 2],
  ['tax-abatements', 2],
  ['police-jail-budget', 2],
  ['public-employee-bargaining', 2],
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'boston-mayor': [
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    // Charter § 70: the mayor appoints the school committee, which decides.
    ['school-governance', 1],
  ],
  'boston-council-at-large': BOSTON_COUNCIL,
  'boston-council-district': BOSTON_COUNCIL,
  // Charter § 4-2(b): the mayor chairs the school committee and votes as any member.
  'worcester-mayor': [['school-governance', 2]],
  'worcester-council-at-large': OTHER_COUNCIL,
  'worcester-council-district': OTHER_COUNCIL,
  'springfield-mayor': [
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['school-governance', 2],
  ],
  'springfield-council-at-large': OTHER_COUNCIL,
  'springfield-council-ward': OTHER_COUNCIL,
  'cambridge-council': OTHER_COUNCIL,
  'lowell-council-at-large': OTHER_COUNCIL,
  'lowell-council-district': OTHER_COUNCIL,
  'somerville-council-at-large': OTHER_COUNCIL,
  'somerville-council-ward': OTHER_COUNCIL,
  'city-council': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['tax-abatements', 2],
    ['police-jail-budget', 2],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
  ],
  'town-select-board': [
    ['property-tax-levy', 2],
    ['property-assessment', 1],
    ['poll-worker-appointments', 2],
    ['police-jail-budget', 2],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
  ],
  // c. 51, § 15: the town clerk sits on the board of registrars of voters.
  'town-clerk': [['election-administration', 2]],
  // c. 44, § 55: the treasurer invests the revenue cash the town does not need yet.
  'town-treasurer': [['public-fund-investment', 3]],
  // c. 39, § 15: the moderator presides over town meeting proceedings and declares all votes.
  'town-moderator': [['election-administration', 1]],
  // c. 87, § 2: the tree warden has the care and control of all public shade trees in the town.
  'town-tree-warden': [['soil-water-conservation', 2]],
};

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Massachusetts statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: maRules,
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

  /** An office's power rows, as the expansion writes them. */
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
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(
            p.source_url.startsWith(GENERAL_LAWS) ||
              p.source_url === SPRINGFIELD_ACT ||
              p.source_url === BOSTON_CHARTER ||
              p.source_url === WORCESTER_CHARTER,
            p.source_url,
          ).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // The tree warden has care and control of public shade trees (c. 87, § 2), and the moderator
    // carries c. 39, § 15's meeting-voting supervision power.
    expect(entry('town-tree-warden').powers).toEqual([
      {
        power: 'soil-water-conservation',
        relevance: 2,
        source_url: `${GENERAL_LAWS}TitleXIV/Chapter87/Section2`,
        quote:
          'He shall have the care and control of all public shade trees, shrubs and growths in the town, except those within a state highway, and those in public parks or open places under the jurisdiction of the park commissioners, and shall have care and control of the latter, if so requested in writing by the park commissioners, and shall enforce all the provisions of law for the preservation of such trees, shrubs and growths.',
        citation: 'M.G.L. c. 87, § 2',
      },
    ]);
    expect(entry('town-moderator').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['election-administration', 1],
    ]);
    // Placeholder entries carry their statute powers in the template, while expanded placeholder
    // offices get no power rows.
    expect(entry('town-select-board').powers.map((p) => [p.power, p.relevance])).toEqual(
      STATUTE_POWERS['town-select-board'],
    );
    expect(entry('city-council').powers.map((p) => [p.power, p.relevance])).toEqual(
      STATUTE_POWERS['city-council'],
    );

    const cases: [string, string, string][] = [
      [BOSTON_CITY, 'Boston city Mayor', 'boston-mayor'],
      [BOSTON_CITY, 'Boston city City Council, At Large', 'boston-council-at-large'],
      [BOSTON_CITY, 'Boston city City Council, District 4', 'boston-council-district'],
      [NANTUCKET_TOWN, 'Nantucket town Town Clerk', 'town-clerk'],
      [NANTUCKET_TOWN, 'Nantucket town Town Treasurer', 'town-treasurer'],
      [NANTUCKET_TOWN, 'Nantucket town Moderator', 'town-moderator'],
      [NANTUCKET_TOWN, 'Nantucket town Tree Warden', 'town-tree-warden'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      expect(powerRows(jurisdiction, title), title).toEqual(entryRows(key));
      expect(
        powerRows(jurisdiction, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }
    // The quotes the expansion carries are the statutes' and the charter's own words.
    expect(
      powerRows(BOSTON_CITY, 'Boston city Mayor').find(([power]) => power === 'school-governance'),
    ).toEqual([
      'school-governance',
      1,
      'The mayor of Boston shall have the power to appoint the seven members of the school committee subject to the provisions governing the nominating panel',
      BOSTON_CHARTER,
    ]);
    expect(powerRows(NANTUCKET_TOWN, 'Nantucket town Town Treasurer')).toEqual([
      [
        'public-fund-investment',
        3,
        'A treasurer of a city, town, district or regional school district may invest or deposit the portion of revenue cash as the treasurer shall deem not required to pay expenses until the cash is available',
        `${GENERAL_LAWS}TitleVII/Chapter44/Section55`,
      ],
    ]);
    // Expanded placeholder offices have no power rows.
    expect(powerRows(NANTUCKET_TOWN, 'Nantucket town Select Board')).toEqual([]);
    expect(powerRows(CHELSEA_CITY, 'Chelsea city City Council')).toEqual([]);
  });

  it("terms start as the law says: Boston's charter fixes the day", () => {
    const rule = (key: string) => entry(key).term_start?.value ?? null;
    // Charter § 9: "the municipal year thereof shall begin on the first Monday in January"; the
    // mayor holds office "for the four municipal years following the municipal year in which he
    // is elected" (§ 12), a councillor for the two (§ 14).
    const firstMondayOfJanuary = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    for (const key of ['boston-mayor', 'boston-council-at-large', 'boston-council-district']) {
      expect(rule(key), key).toEqual(firstMondayOfJanuary);
      expect(entry(key).term_start?.source_url, key).toBe(BOSTON_CHARTER);
    }
    expect(entry('boston-mayor').term_start?.citation).toBe('Boston City Charter §§ 9, 12');
    // A mayor elected in November 2025 takes office on Monday 5 January 2026.
    const boston = entry('boston-mayor').term_start?.value;
    if (boston === undefined) throw new Error('boston-mayor term_start');
    expect(termStartDate(boston, 2025)).toBe('2026-01-05');
    // M.G.L. c. 41, s. 107: town officers begin the day after election, and the town clerk begins
    // on the seventh day after election. Other charter cities stay null.
    expect(rule('town-clerk')).toEqual({
      kind: 'days_after_election',
      days: 7,
      nth_weekday: null,
    });
    for (const key of [
      'town-select-board',
      'town-treasurer',
      'town-tree-warden',
      'town-moderator',
    ]) {
      expect(rule(key), key).toEqual({
        kind: 'days_after_election',
        days: 1,
        nth_weekday: null,
      });
    }
    for (const key of [
      'worcester-mayor',
      'worcester-council-at-large',
      'worcester-council-district',
      'springfield-mayor',
      'springfield-council-at-large',
      'springfield-council-ward',
      'cambridge-council',
      'lowell-council-at-large',
      'lowell-council-district',
      'city-council',
    ]) {
      expect(rule(key), key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers: the town officers', () => {
    // c. 41, § 1 elects a town clerk, a town treasurer and a tree warden in every town not
    // providing otherwise, and c. 39, § 14 the moderator, each on the town's own annual election.
    for (const key of ['town-clerk', 'town-treasurer', 'town-tree-warden', 'town-moderator']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set, e.seats.count?.value], key).toEqual([
        'township-officer',
        'ma_muni_town_annual',
        'ma_muni_town_nomination',
        1,
      ]);
    }
    expect(
      officesOf(merged, NANTUCKET_TOWN)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['Nantucket town Moderator', 1, false],
      ['Nantucket town Planning Board', 1, false],
      ['Nantucket town Town Clerk', 1, false],
      ['Nantucket town Town Treasurer', 1, false],
      ['Nantucket town Tree Warden', 1, false],
    ]);
    // The town fixes its elected officers' pay each year (c. 41, § 108), with no cap: no amount and
    // no maximum.
    for (const title of ['Nantucket town Town Clerk', 'Nantucket town Town Treasurer']) {
      const o = mergedOffice(NANTUCKET_TOWN, title);
      expect([o.pay_kind, o.pay_amount_cents, o.pay_max_cents], title).toEqual([null, null, null]);
    }
  });

  it('models Worcester with 11 total seats (1 mayor + 5 other at-large + 5 district) without double-counting the mayor', () => {
    expect(entry('worcester-mayor').seats.count?.value).toBe(1);
    expect(entry('worcester-council-at-large').seats.count?.value).toBe(5);
    expect(entry('worcester-council-at-large').body_size?.value).toBe(11);
    expect(entry('worcester-council-district').seats.district_count?.value).toBe(5);
    expect(entry('worcester-council-district').body_size?.value).toBe(11);
  });

  it('models Natick elected Planning Board Associate Member for a five-year term and elected town boards for Freetown, Bedford, and Milton', () => {
    const natickAssoc = entry('natick-planning-board-associate');
    expect(natickAssoc.applies_to?.unit_keys).toEqual(['census:166526']);
    expect(natickAssoc.seats.count?.value).toBe(1);
    expect(natickAssoc.term_years?.value).toBe(5);

    expect(entry('town-planning-board').applies_to?.unit_keys).toContain('census:166479'); // Freetown
    expect(entry('town-planning-board').applies_to?.unit_keys).toContain('census:183905'); // Bedford
    expect(entry('town-planning-board').applies_to?.unit_keys).toContain('census:166540'); // Milton
    expect(entry('town-water-sewer-commission').applies_to?.unit_keys).toContain('census:166479');
    expect(entry('town-cemetery-commission').applies_to?.unit_keys).toContain('census:166540');
    expect(entry('town-library-trustees').applies_to?.unit_keys).toContain('census:183905');
  });

  it('models Representative Town Meeting precinct offices for 25 verified towns while holding Plymouth', () => {
    const townType = template.government_types.find((t) => t.key === 'town');
    expect(townType).toBeDefined();
    const rtmEntries = (townType?.offices ?? []).filter((o) => o.key.endsWith('-town-meeting'));
    expect(rtmEntries).toHaveLength(25);
    // All town meeting entries use township-officer so town-select-board (township-board) is never suppressed.
    expect(rtmEntries.every((o) => o.office_type === 'township-officer')).toBe(true);
    expect(rtmEntries.some((o) => o.key.includes('plymouth'))).toBe(false);
    expect(entry('falmouth-town-meeting').body_size?.value).toBe(243);
    expect(entry('reading-town-meeting').body_size?.value).toBe(192);
    expect(entry('auburn-town-meeting').body_size?.value).toBe(120);

    const wellesley = entry('wellesley-town-meeting');
    expect(wellesley.seats.district_count?.value).toBe(8);
    expect(wellesley.seats.label_pattern).toBe('Precinct {letter}');
    expect(wellesley.seats.per_district).toBe(30);
    expect(wellesley.body_size?.value).toBe(240);

    const milton = entry('milton-town-meeting');
    expect(milton.seats.district_count?.value).toBe(10);
    expect(milton.seats.district_labels).toHaveLength(10);
    expect(milton.body_size?.value).toBe(279);
    const miltonSeatSum = (milton.seats.district_labels ?? []).reduce(
      (sum, item) => sum + (typeof item === 'string' ? 1 : item.seats),
      0,
    );
    expect(miltonSeatSum).toBe(279);

    const dartmouth = entry('dartmouth-town-meeting');
    expect(dartmouth.seats.district_count?.value).toBe(9);
    expect(dartmouth.seats.per_district).toBe(34);
    expect(dartmouth.body_size?.value).toBe(306);
  });

  it('excludes verified non-elected town clerks, treasurers, and tree wardens while holding single-proof towns', () => {
    const clerkExcluded = new Set(entry('town-clerk').applies_to?.exclude_unit_keys ?? []);
    const treasurerExcluded = new Set(entry('town-treasurer').applies_to?.exclude_unit_keys ?? []);
    const wardenExcluded = new Set(entry('town-tree-warden').applies_to?.exclude_unit_keys ?? []);

    // 79 two-proof exclusions (9 clerks, 25 treasurers, 45 tree wardens) plus Natick appointed
    // clerk and Milton May 2026 official sheet (treasurer and tree warden) = 82 total.
    expect(clerkExcluded.size).toBe(10);
    expect(treasurerExcluded.size).toBe(26);
    expect(wardenExcluded.size).toBe(46);

    // Verified removals: Natick clerk & tree warden, Milton treasurer & tree warden, Rutland tree
    // warden, Bourne treasurer & tree warden.
    expect(clerkExcluded.has('census:166526')).toBe(true); // Natick town
    expect(wardenExcluded.has('census:166526')).toBe(true); // Natick town
    expect(treasurerExcluded.has('census:166540')).toBe(true); // Milton town
    expect(wardenExcluded.has('census:166540')).toBe(true); // Milton town
    expect(wardenExcluded.has('census:183900')).toBe(true); // Rutland town
    expect(clerkExcluded.has('census:183900')).toBe(false); // Rutland elects town clerk
    expect(treasurerExcluded.has('census:166457')).toBe(true); // Bourne town
    expect(wardenExcluded.has('census:166457')).toBe(true); // Bourne town

    // Single-proof towns (Marblehead, Worthington, New Salem) remain held (not excluded) and show
    // no computed vote date because ma_muni_town_annual emits no schedule dates.
    expect(treasurerExcluded.has('census:166489')).toBe(false); // Marblehead town
    expect(wardenExcluded.has('census:166489')).toBe(false); // Marblehead town
    expect(treasurerExcluded.has('census:166518')).toBe(false); // Worthington town
    expect(wardenExcluded.has('census:193472')).toBe(false); // New Salem town
    expect(clerkExcluded.has('census:183915')).toBe(false); // Nantucket town
  });

  it('models Springfield Mayor with four-year term and excludes Natick appointed Town Clerk', () => {
    const springfieldMayor = entry('springfield-mayor');
    expect([
      springfieldMayor.office_type,
      springfieldMayor.applies_to?.name_pattern,
      springfieldMayor.seats.count?.value,
      springfieldMayor.term_years?.value,
    ]).toEqual(['mayor', '^Springfield city$', 1, 4]);

    // Natick Home Rule Charter § 6-5 (Amendment 48, March 2023) makes the Town Clerk appointed by
    // the Town Administrator rather than elected (superseding § 3-1).
    expect(entry('town-clerk').applies_to?.exclude_unit_keys).toContain('census:166526');
  });

  it('prevents duplicate town boards with reordered title words and keeps Natick and Chelmsford select boards intact', () => {
    const townGroup = fragment.template.government_types.find((g) => g.key === 'town');
    expect(townGroup).toBeDefined();

    // Every town office key must be unique, and no single town may carry two offices whose
    // significant title words match in any order (preventing silent duplicates such as
    // `Park Commission` vs `Parks and Recreation` or `Trust Funds` vs `Commissioners of Trust Funds`).
    const stopWords = new Set(['and', 'of', 'the', 'town', 'board', 'commission', 'commissioners']);
    const stem = (word: string) =>
      word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word;
    const wordSignature = (title: string): string =>
      title
        .replace(/\{[^}]+\}/gu, ' ')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, ' ')
        .trim()
        .split(/\s+/u)
        .filter((w) => w !== '' && !stopWords.has(w))
        .map(stem)
        .sort()
        .join('|');

    const keys = new Set<string>();
    const seenByUnitAndSig = new Map<string, string>();
    for (const office of townGroup?.offices ?? []) {
      expect(keys.has(office.key), `duplicate template key ${office.key}`).toBe(false);
      keys.add(office.key);
      // Precinct town-meeting offices must never share township-board with Select Boards.
      expect(office.key).not.toMatch(/^(?:natick|chelmsford)-town-meeting-precinct-/u);
      const sig = wordSignature(office.title);
      if (sig === '') continue;
      for (const unitKey of office.applies_to?.unit_keys ?? []) {
        const pair = `${unitKey}|${sig}`;
        const prev = seenByUnitAndSig.get(pair);
        expect(
          prev,
          `unit ${unitKey} has duplicate board titles (${prev ?? ''} vs ${office.key}: ${office.title})`,
        ).toBeUndefined();
        seenByUnitAndSig.set(pair, office.key);
      }
    }
  });

  it('routes all 42 direct Massachusetts mayoral elections (CR-93) while excluding council-chosen Cambridge and Lowell', () => {
    const cityGroup = fragment.template.government_types.find((g) => g.key === 'city');
    expect(cityGroup).toBeDefined();

    const mayorEntries = (cityGroup?.offices ?? []).filter((o) => o.office_type === 'mayor');
    const routedUnitKeys = mayorEntries.flatMap((o) => o.applies_to?.unit_keys ?? []);

    // 3 existing name_pattern templates (Boston, Worcester, Springfield) + 42 exact unit_keys
    expect(mayorEntries.filter((o) => o.applies_to?.name_pattern !== null)).toHaveLength(3);
    expect(routedUnitKeys).toHaveLength(42);
    expect(new Set(routedUnitKeys).size).toBe(42);

    // Council-chosen mayors Cambridge and Lowell, and Chelsea (city manager), are NEVER in mayor routes
    expect(routedUnitKeys).not.toContain('census:166448'); // Cambridge
    expect(routedUnitKeys).not.toContain('census:166449'); // Lowell
    expect(routedUnitKeys).not.toContain('census:106075'); // Chelsea

    // Verified charter term lengths vs held/unconfirmed term lengths
    expect(entry('framingham-mayor').term_years?.value).toBe(4);
    expect(entry('amesbury-mayor').term_years?.value).toBe(4);
    expect(entry('attleboro-mayor').term_years?.value).toBe(2);
    expect(entry('braintree-mayor').term_years?.value).toBe(4);
    expect(entry('gardner-mayor').term_years?.value).toBe(2);
    expect(entry('waltham-mayor').term_years?.value).toBe(4);
    expect(entry('weymouth-mayor').term_years?.value).toBe(4);
    // Taunton (census:128102) and Malden (census:166450) stay term_years: null pending referendum/edition proof
    expect(entry('city-mayor').applies_to?.unit_keys).toContain('census:128102');
    expect(entry('city-mayor').applies_to?.unit_keys).toContain('census:166450');
    expect(entry('city-mayor').term_years).toBeNull();
  });

  it('splits Framingham, Haverhill, Lawrence, Malden, and Waltham city councils and adds Framingham library and cemetery trustees (CR-94)', () => {
    // Framingham: 2 at-large (4y) + 9 districts (2y) = 11 council + 12 library + 5 cemetery unpaid staggered trustees
    expect(entry('framingham-council-at-large').seats.count?.value).toBe(2);
    expect(entry('framingham-council-at-large').term_years?.value).toBe(4);
    expect(entry('framingham-council-district').seats.district_count?.value).toBe(9);
    expect(entry('framingham-council-district').term_years?.value).toBe(2);

    const library = entry('framingham-library-trustees');
    expect(library.office_type).toBe('city-officer');
    expect(library.seats.count?.value).toBe(12);
    expect(library.body_size?.value).toBe(12);
    expect(library.stagger.map((g) => g.seats)).toEqual([6, 6]);
    expect(library.pay).toMatchObject({ kind: 'none', amount_cents: 0 });

    const cemetery = entry('framingham-cemetery-trustees');
    expect(cemetery.office_type).toBe('city-officer');
    expect(cemetery.seats.count?.value).toBe(5);
    expect(cemetery.body_size?.value).toBe(5);
    expect(cemetery.stagger.map((g) => g.seats)).toEqual([2, 3]);
    expect(cemetery.pay).toMatchObject({ kind: 'none', amount_cents: 0 });

    // Haverhill 4+7=11, Lawrence 3+6(A-F)=9, Malden 3+8=11, Waltham 6+9=15
    expect(entry('haverhill-council-at-large').seats.count?.value).toBe(4);
    expect(entry('haverhill-council-ward').seats.district_count?.value).toBe(7);
    expect(entry('lawrence-council-at-large').seats.count?.value).toBe(3);
    expect(entry('lawrence-council-district').seats.district_count?.value).toBe(6);
    expect(entry('lawrence-council-district').seats.label_pattern).toBe('District {letter}');
    expect(entry('malden-council-at-large').seats.count?.value).toBe(3);
    expect(entry('malden-council-ward').seats.district_count?.value).toBe(8);
    expect(entry('waltham-council-at-large').seats.count?.value).toBe(6);
    expect(entry('waltham-council-ward').seats.district_count?.value).toBe(9);
  });
});
