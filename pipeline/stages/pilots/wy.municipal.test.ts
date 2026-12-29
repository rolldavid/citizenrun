// Wyoming's municipal family (D-950): the fragment `data/templates/wy/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part on Wyoming's legal
// holidays, and expanded over the captured units of Cheyenne and Casper (cited cities), Gillette (a
// first class city on the default), Mills and Albin (towns on the default) and Pinedale (a town that
// elects in May under its charter ordinance). Every expected value below is written by hand from the
// fragment and its cited sections (W.S. 15-11-102, 15-11-103, 15-11-201, 22-2-104, 22-23-201,
// 22-23-202, 22-23-302) and the cities' own pages, never computed by the code under test. Only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { wyRules } from '@citizenrun/rules/states/wy';
import { wyHolidays } from '@citizenrun/rules/states/wy/holidays';
import {
  WY_MUNI_CHARTER,
  WY_MUNI_GENERAL,
  WY_MUNI_NONPARTISAN,
  WY_MUNI_TOWN_MAY,
  wyMunicipalPart,
} from '@citizenrun/rules/states/wy/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy', 'municipal');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'wy',
  'municipal',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const CHEYENNE = 'census:115492'; // Cheyenne city, population 65,704
const CASPER = 'census:136964'; // Casper city, population 58,823
const GILLETTE = 'census:209932'; // Gillette city, population 33,846
const MILLS = 'census:177867'; // Mills town, population 4,584
const ALBIN = 'census:177861'; // Albin town, population 162
const PINEDALE = 'census:136967'; // Pinedale town, population 2,005

/** The part alone with the state's holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'WY',
  holidays: wyHolidays,
  parts: [wyMunicipalPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'wy-municipal-'));
  const templatePath = join(tmp, 'wy.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(PART_RULES, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return only;
}

function electionRows(key: string, title: string) {
  return electionsOf(run, officeTitled(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.fee_cents]),
  ]);
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

describe('Wyoming municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'WY' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'WY',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      municipalTypes().flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...wyMunicipalPart.schedules, ...wyMunicipalPart.trackSets].sort(),
    );
    expect([...named].sort()).toEqual(
      [WY_MUNI_CHARTER, WY_MUNI_GENERAL, WY_MUNI_NONPARTISAN, WY_MUNI_TOWN_MAY].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('wy_muni_'), id).toBe(true);
    }
  });

  it('writes one municipal type for the cities and towns, with every entry nonpartisan', () => {
    // Wyoming's listing holds municipal units only (UNIT_TYPE 2); the state has no township
    // government. Towns and cities are told apart by the TIGER name's legal suffix.
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.elected.citation,
        type.offices.map((o) => [o.key, o.office_type, o.applies_to?.name_pattern ?? null]),
      ]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        true,
        'W.S. 15-11-101',
        [
          ['town-mayor', 'mayor', '^(?!Pinedale town$).* town$'],
          ['town-council', 'city-council', '^(?!Pinedale town$).* town$'],
          ['city-mayor', 'mayor', '^(?!(Casper city|Cheyenne city|Laramie city)$).* city$'],
          [
            'city-council',
            'city-council',
            '^(?!(Casper city|Cheyenne city|Laramie city)$).* city$',
          ],
          ['cheyenne-mayor', 'mayor', '^Cheyenne city$'],
          ['cheyenne-council', 'city-council', '^Cheyenne city$'],
          ['casper-council', 'city-council', '^Casper city$'],
          ['laramie-council', 'city-council', '^Laramie city$'],
          ['pinedale-mayor', 'mayor', '^Pinedale town$'],
          ['pinedale-council', 'city-council', '^Pinedale town$'],
        ],
      ],
    ]);
    const entries = municipalTypes().flatMap((type) => type.offices);
    for (const entry of entries) {
      // 22-23-102: "All municipal offices are nonpartisan".
      expect([entry.partisan?.value, entry.partisan?.citation], entry.key).toEqual([
        false,
        'W.S. 22-23-102',
      ]);
      expect(entry.term_years?.value, entry.key).toBe(4);
      expect(entry.term_limit_terms, entry.key).toBeNull();
    }
    // The default patterns select by legal kind and leave out the cited units.
    const towns = new RegExp(entries[0]?.applies_to?.name_pattern ?? '');
    const cities = new RegExp(entries[2]?.applies_to?.name_pattern ?? '');
    expect(
      ['Mills town', 'Albin town', 'Pinedale town', 'Gillette city'].map((n) => towns.test(n)),
    ).toEqual([true, true, false, false]);
    expect(
      ['Gillette city', 'Cheyenne city', 'Casper city', 'Laramie city', 'Mills town'].map((n) =>
        cities.test(n),
      ),
    ).toEqual([true, false, false, false, false]);
  });

  it('a town elects one mayor and four councilmen, two at each general election', () => {
    const council = municipalTypes()
      .flatMap((type) => type.offices)
      .find((o) => o.key === 'town-council');
    // 15-11-102: one mayor and four councilmen at large for four years; 15-11-201: two councilmen
    // at each general election, so the two groups of two take alternate even years.
    expect([
      council?.seats.count?.value,
      council?.body_size?.value,
      council?.stagger,
      council?.seats.count?.citation,
    ]).toEqual([
      4,
      4,
      [
        { group: 'A', seats: 2, every: 4, first: 2024 },
        { group: 'B', seats: 2, every: 4, first: 2026 },
      ],
      'W.S. 15-11-102',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // A town on the default: the mayor and the four-member council, on the unit's place district.
    const town = (name: string, district: string) => [
      [`${name} Council`, 'city-council', 4, false, district],
      [`${name} Mayor`, 'mayor', 1, false, district],
    ];
    expect(unitOffices(MILLS)).toEqual(town('Mills town', 'tiger:place:5653460'));
    expect(unitOffices(ALBIN)).toEqual(town('Albin town', 'tiger:place:5600825'));
    expect(unitOffices(PINEDALE)).toEqual(town('Pinedale town', 'tiger:place:5661580'));
    // A first class city on the default: the mayor and the council placeholder (08 section 5.6
    // rule 2: one office, placeholder, its size the city's own ordinance's).
    expect(unitOffices(GILLETTE)).toEqual([
      ['Gillette city Council', 'city-council', 1, true, 'tiger:place:5631855'],
      ['Gillette city Mayor', 'mayor', 1, false, 'tiger:place:5631855'],
    ]);
    // Cheyenne: the mayor at large and three wards of three members each, standing in through the
    // city's own district (PIPE-expand step 2's parent_fallback; no ward geometry is loaded).
    const ward = (city: string, key: string, n: number) => [
      `${city} Council, Ward ${String(n)}`,
      'city-council',
      3,
      false,
      `parent_fallback:${key}:ward-${String(n)}`,
    ];
    expect(unitOffices(CHEYENNE)).toEqual([
      ward('Cheyenne city', CHEYENNE, 1),
      ward('Cheyenne city', CHEYENNE, 2),
      ward('Cheyenne city', CHEYENNE, 3),
      ['Cheyenne city Mayor', 'mayor', 1, false, 'tiger:place:5613900'],
    ]);
    // Casper: the city manager form, its council chooses the mayor; three wards of three.
    expect(unitOffices(CASPER)).toEqual([
      ward('Casper city', CASPER, 1),
      ward('Casper city', CASPER, 2),
      ward('Casper city', CASPER, 3),
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of today (2026-12-15) runs from 2025-11-10 to 2029-12-14. The municipal primary and
    // general (22-23-201(a), 22-2-104): 2026, the third Monday in August is the 17th and the first
    // Monday in November the 2nd, so Tuesday August 18 and Tuesday November 3; 2028, the 21st and
    // the 6th, so Tuesday August 22 and Tuesday November 7. The application runs from 96 to 81 days
    // before the primary (22-23-302) with a $25 fee: Thursday May 14 to Friday May 29, 2026, and
    // Thursday May 18 to Friday June 2, 2028. The general takes no filing.
    const app2026 = ['nonpartisan', '2026-05-14', '2026-05-29', 2_500];
    const app2028 = ['nonpartisan', '2028-05-18', '2028-06-02', 2_500];
    const both = [
      ['2026-08-18', 'primary', app2026],
      ['2026-11-03', 'general'],
      ['2028-08-22', 'primary', app2028],
      ['2028-11-07', 'general'],
    ];
    // A town's council: group B (two seats, first 2026) and group A (two seats, first 2024) take
    // alternate even years, so every municipal election elects two; the next, 2028's, two.
    expect(electionRows(MILLS, 'Mills town Council')).toEqual(both);
    expect(officeTitled(MILLS, 'Mills town Council').seats_up_next).toBe(2);
    // A first class city's council placeholder is elected at each municipal election, its seats up
    // not known.
    expect(electionRows(GILLETTE, 'Gillette city Council')).toEqual(both);
    expect(officeTitled(GILLETTE, 'Gillette city Council').seats_up_next).toBeNull();
    // Cheyenne's mayor was on the 2024 ballot (the Laramie County Clerk's 2024 roster) for four
    // years: next in 2028.
    expect(electionRows(CHEYENNE, 'Cheyenne city Mayor')).toEqual(both.slice(2));
    expect(officeTitled(CHEYENNE, 'Cheyenne city Mayor').seats_up_next).toBe(1);
    // Pinedale's May election (22-23-202(a)(iii)): the Tuesday next following the first Monday in
    // May, May 5 in 2026 and May 2 in 2028. Its 2022 proclamation elected the mayor and two council
    // members: the mayor again in 2026, the council's groups in 2026 (2022's) and 2028 (2024's).
    // No track: its ordinance nominates.
    expect(electionRows(PINEDALE, 'Pinedale town Council')).toEqual([
      ['2026-05-05', 'general'],
      ['2028-05-02', 'general'],
    ]);
    expect(electionRows(PINEDALE, 'Pinedale town Mayor')).toEqual([
      ['2026-05-05', 'general'],
      ['2030-05-07', 'general'],
    ]);
    // A mayor whose years no source gives has no generated election (D-923; PIPE-expand step 10).
    expect(electionsOf(run, officeTitled(MILLS, 'Mills town Mayor').slug)).toEqual([]);
    expect(electionsOf(run, officeTitled(GILLETTE, 'Gillette city Mayor').slug)).toEqual([]);
    // Multi-seat staggered ward councils (Casper, Cheyenne, Laramie: three seats per ward) vote on
    // every regular municipal election with per-ward seats up open (elected in part).
    expect(electionRows(CASPER, 'Casper city Council, Ward 1')).toEqual(both);
    expect(officeTitled(CASPER, 'Casper city Council, Ward 1').seats_up_next).toBeNull();
    expect(electionRows(CHEYENNE, 'Cheyenne city Council, Ward 3')).toEqual(both);
    expect(officeTitled(CHEYENNE, 'Cheyenne city Council, Ward 3').seats_up_next).toBeNull();
  });

  it('terms start as the law says', () => {
    // 22-23-404: "commences on the first Monday in January following the general election".
    const entry = municipalTypes()
      .flatMap((type) => type.offices)
      .find((o) => o.key === 'town-council');
    const rule = entry?.term_start?.value;
    expect(entry?.term_start?.citation).toBe('W.S. 22-23-404');
    expect(rule === undefined ? null : termStartDate(rule, 2026)).toBe('2027-01-04');
    expect(rule === undefined ? null : termStartDate(rule, 2028)).toBe('2029-01-01');
  });

  it('no computed date in a fixture', async () => {
    // data/wave-dates.yaml's first-2028-window dates are computed from statute (D-380): no fixture
    // of this family holds a 2028 date.
    const names = [
      '2022-municipal.fixtures.ts',
      '2022-town.fixtures.ts',
      '2024-municipal.fixtures.ts',
      '2024-town.fixtures.ts',
      '2026-municipal.fixtures.ts',
      '2026-town.fixtures.ts',
    ];
    for (const name of names) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text.includes('2028-'), name).toBe(false);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: each mayor's and council's powers are quoted from the Wyoming Statutes as the
// Legislature publishes them (titles 15, 27 and 39), and every expected value is written by hand
// from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'wy');
const TITLE = (n: string) => `https://wyoleg.gov/statutes/compress/title${n}.pdf`;

type Cited = [power: string, relevance: number, title: string, citation: string];
type PowerRow = [string, number];

/** Rows in the expansion's order: by power id. */
function byPower<T extends readonly [string, ...unknown[]]>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// A council (the governing body, 15-1-101(a)(vi)): 15-1-601(b) zoning districts; 15-1-103(a)(xxv)
// building construction standards; (xxxiv) the police department; (xxix) the board of health;
// (xi) streets; 27-10-104 bargaining with the fire fighters' agent, unresolved issues going to
// arbitration (27-10-105); 15-7-101(a)(ii) water rates, unless a board of public utilities runs the
// water works (15-7-404). The levy: a town's council fixes it (15-2-201(b)); a city notifies the
// county commissioners of the amount to collect (39-13-104(k)(i)), within eight mills (39-13-104(c)).
const council = (levy: Cited): Cited[] => [
  ['zoning-land-use', 3, '15', 'W.S. 15-1-601(b)'],
  ['building-energy-codes', 2, '15', 'W.S. 15-1-103(a)(xxv)'],
  ['police-jail-budget', 2, '15', 'W.S. 15-1-103(a)(xxxiv)'],
  ['public-health-programs', 2, '15', 'W.S. 15-1-103(a)(xxix)'],
  ['local-transport-funding', 2, '15', 'W.S. 15-1-103(a)(xi)'],
  levy,
  ['public-employee-bargaining', 2, '27', 'W.S. 27-10-104'],
  ['water-supply-rates', 2, '15', 'W.S. 15-7-101(a)(ii)'],
];
const TOWN_COUNCIL = council(['property-tax-levy', 2, '15', 'W.S. 15-2-201(b)']);
const CITY_COUNCIL = council(['property-tax-levy', 2, '39', 'W.S. 39-13-104(k)(i)']);

// A mayor signs or vetoes every ordinance, resolution and contract and vetoes items of the
// appropriation ordinance, the council overriding by two thirds (15-2-104 in a town, 15-3-201 in a
// first class city).
const mayor = (citation: string): Cited[] => [
  ['zoning-land-use', 2, '15', citation],
  ['police-jail-budget', 2, '15', citation],
  ['property-tax-levy', 2, '15', citation],
  ['public-employee-bargaining', 2, '15', citation],
];

const CITED: Record<string, Cited[]> = {
  'town-mayor': mayor('W.S. 15-2-104'),
  'town-council': TOWN_COUNCIL,
  'city-mayor': mayor('W.S. 15-3-201'),
  'cheyenne-mayor': mayor('W.S. 15-3-201'),
  'cheyenne-council': CITY_COUNCIL,
  'casper-council': CITY_COUNCIL,
  'laramie-council': CITY_COUNCIL,
  'pinedale-mayor': mayor('W.S. 15-2-104'),
  'pinedale-council': TOWN_COUNCIL,
};

describe('Wyoming statute pass, municipal', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: wyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's municipal entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one municipal entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers.filter((p) => p.office_key === only.slug);
  }

  const pairs = (cited: Cited[]): PowerRow[] =>
    byPower(cited.map(([power, relevance]): PowerRow => [power, relevance]));

  // Each saved unit's office and the entry it comes from.
  const OFFICES: [unit: string, title: string, key: string][] = [
    [MILLS, 'Mills town Mayor', 'town-mayor'],
    [MILLS, 'Mills town Council', 'town-council'],
    [ALBIN, 'Albin town Council', 'town-council'],
    [GILLETTE, 'Gillette city Mayor', 'city-mayor'],
    [CHEYENNE, 'Cheyenne city Mayor', 'cheyenne-mayor'],
    [CHEYENNE, 'Cheyenne city Council, Ward 1', 'cheyenne-council'],
    [CHEYENNE, 'Cheyenne city Council, Ward 3', 'cheyenne-council'],
    [CASPER, 'Casper city Council, Ward 2', 'casper-council'],
    [PINEDALE, 'Pinedale town Mayor', 'pinedale-mayor'],
    [PINEDALE, 'Pinedale town Council', 'pinedale-council'],
  ];

  it('the merged folder carries this fragment', () => {
    for (const entry of municipalTypes().flatMap((type) => type.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    for (const [key, cited] of Object.entries(CITED)) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): Cited => [
          p.power,
          p.relevance,
          p.source_url.replace(/^.*title(\d+)\.pdf$/, '$1'),
          p.citation,
        ]),
        key,
      ).toEqual(cited);
      for (const p of written.powers) {
        expect(p.source_url, `${key} ${p.power}`).toBe(TITLE(p.source_url.slice(-6, -4)));
        expect(p.quote.trim(), `${key} ${p.power}`).not.toBe('');
      }
    }
    for (const [unit, title, key] of OFFICES) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
        title,
      ).toEqual(
        byPower(mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])),
      );
      expect(rows.length, title).toBe(CITED[key]?.length);
    }
    // Quotes word for word: the zoning grant, a city's and a town's levy, a mayor's item veto.
    expect(
      powersOf(MILLS, 'Mills town Council')
        .filter((r) => r.power_id === 'zoning-land-use')
        .map((r) => [r.quote, r.source_url]),
    ).toEqual([
      [
        '(b) The governing body may divide the city or town into districts of such number, shape and area as it deems necessary, and within those districts it may regulate and restrict the erection, construction, reconstruction, alteration, repair or use of buildings, structures or land.',
        TITLE('15'),
      ],
    ]);
    expect(
      powersOf(CASPER, 'Casper city Council, Ward 1')
        .filter((r) => r.power_id === 'property-tax-levy')
        .map((r) => r.source_url),
    ).toEqual([TITLE('39')]);
    expect(
      powersOf(PINEDALE, 'Pinedale town Council')
        .filter((r) => r.power_id === 'property-tax-levy')
        .map((r) => r.quote),
    ).toEqual([
      '(b) The governing body of each incorporated town, prior to adoption of the budget, shall determine the amount of general taxes necessary to provide for the current expenses of the town and determine the amount of any special tax or assessment levies.',
    ]);
    expect(
      powersOf(GILLETTE, 'Gillette city Mayor')
        .filter((r) => r.power_id === 'police-jail-budget')
        .map((r) => r.quote),
    ).toEqual([
      'The mayor may veto any item of any appropriation ordinance and approve the remainder thereof.',
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The councils' lists replace the type's twelve defaults: the sections read grant a Wyoming city
    // or town no rent rule, no tax abatement, no local wage standard and no local campaign finance
    // rule, and the rates of a franchised utility are the Public Service Commission's
    // (15-1-103(b)(ii)); none is carried. Water rates are added.
    expect([...(defaults.get('city-council') ?? new Map<string, number>())]).toEqual([
      ['zoning-land-use', 3],
      ['rent-tenant-rules', 3],
      ['building-energy-codes', 2],
      ['utility-rates', 2],
      ['tax-abatements', 3],
      ['local-wage-labor-standards', 3],
      ['police-jail-budget', 2],
      ['public-health-programs', 2],
      ['local-transport-funding', 2],
      ['local-campaign-finance', 3],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
    ]);
    const dropped = [
      'rent-tenant-rules',
      'utility-rates',
      'tax-abatements',
      'local-wage-labor-standards',
      'local-campaign-finance',
    ];
    for (const [unit, title, cited] of [
      [MILLS, 'Mills town Council', TOWN_COUNCIL],
      [CHEYENNE, 'Cheyenne city Council, Ward 2', CITY_COUNCIL],
      [CASPER, 'Casper city Council, Ward 3', CITY_COUNCIL],
    ] as const) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance]),
        title,
      ).toEqual(pairs(cited));
      for (const id of dropped) {
        expect(
          rows.some((r) => r.power_id === id),
          `${title} ${id}`,
        ).toBe(false);
      }
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      }
    }
    // A mayor's zoning falls from the type's 3 to 2 (the council zones, the mayor signs or vetoes)
    // and the rent rule is not carried; the veto reaches the levy and the budget.
    expect([...(defaults.get('mayor') ?? new Map<string, number>())]).toEqual([
      ['zoning-land-use', 3],
      ['rent-tenant-rules', 3],
      ['public-employee-bargaining', 2],
    ]);
    for (const [unit, title] of [
      [MILLS, 'Mills town Mayor'],
      [CHEYENNE, 'Cheyenne city Mayor'],
    ] as const) {
      expect(
        powersOf(unit, title).map((r): PowerRow => [r.power_id, r.relevance]),
        title,
      ).toEqual([
        ['police-jail-budget', 2],
        ['property-tax-levy', 2],
        ['public-employee-bargaining', 2],
        ['zoning-land-use', 2],
      ]);
    }
    // The first class city on the default keeps its placeholder council, which takes no expanded
    // power row (PIPE-expand step 2), while its template entry carries the seven statutory
    // municipal governing-body powers (Titles 15 and 27).
    expect(
      mergedEntry('city-council').powers.map((p): Cited => [
        p.power,
        p.relevance,
        p.source_url.replace(/^.*title(\d+)\.pdf$/, '$1'),
        p.citation,
      ]),
    ).toEqual([
      ['zoning-land-use', 3, '15', 'W.S. 15-1-601(b)'],
      ['building-energy-codes', 2, '15', 'W.S. 15-1-103(a)(xxv)'],
      ['police-jail-budget', 2, '15', 'W.S. 15-1-103(a)(xxxiv)'],
      ['public-health-programs', 2, '15', 'W.S. 15-1-103(a)(xxix)'],
      ['local-transport-funding', 2, '15', 'W.S. 15-1-103(a)(xi)'],
      ['public-employee-bargaining', 2, '27', 'W.S. 27-10-104'],
      ['water-supply-rates', 2, '15', 'W.S. 15-7-101(a)(ii)'],
    ]);
    expect(powersOf(GILLETTE, 'Gillette city Council')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 22-23-404: "commences on the first Monday in January following the general election", on
    // every entry elected at the municipal general; Pinedale's charter ordinance sets its own
    // (22-23-202), which was not read.
    const expected = {
      value: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      source_url: TITLE('22'),
      quote:
        'Except as otherwise provided by W.S. 22-23-202, the term of office of a person elected at the municipal general election commences on the first Monday in January following the general election.',
      citation: 'W.S. 22-23-404',
    };
    for (const key of [...Object.keys(CITED), 'city-council']) {
      const start = mergedEntry(key).term_start ?? null;
      if (key.startsWith('pinedale-')) {
        expect(start, key).toBeNull();
        continue;
      }
      expect(start, key).toEqual(expected);
      const rule = start?.value;
      expect(rule === undefined ? null : termStartDate(rule, 2026), key).toBe('2027-01-04');
      expect(rule === undefined ? null : termStartDate(rule, 2028), key).toBe('2029-01-01');
    }
  });
});
