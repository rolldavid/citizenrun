// Georgia's municipal family (D-950): the fragment `data/templates/ga/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over three saved city
// units: Atlanta (Fulton County, 13121), Mountain Park (Fulton County) and the Athens-Clarke County
// unified government (Clarke County, 13059). Every expected value below is written by hand from the
// fragment, the capture's listing rows and the rules, never computed by the code under test. Only
// this family's offices (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { gaRules } from '@citizenrun/rules/states/ga';
import { gaMunicipalPart } from '@citizenrun/rules/states/ga/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const ATLANTA = 'census:194678';
const MOUNTAIN_PARK = 'census:124466';
const ATHENS_CLARKE = 'census:161834';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ga_state_general', 'ga_state_primary'],
  trackSets: ['ga_partisan', 'ga_nonpartisan', 'ga_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ga-municipal-'));
  const templatePath = join(dir, 'ga.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'GA',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'GA', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, gaMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, `${key} ${title}`).toBeDefined();
  return found;
}

function datesOf(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeTitled(key, title)?.slug ?? '').map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Georgia municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'GA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...gaMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...gaMunicipalPart.trackSets].sort(),
    );
  });

  it('Atlanta gets its charter offices', () => {
    // The composite ballot names the mayor, the council president, three at-large posts and twelve
    // districts; each district is its own office of one seat. No placeholder.
    const districts = Array.from({ length: 12 }, (_, i): Row => [
      `Atlanta city City Council Member, District ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]);
    const expected: Row[] = [
      ['Atlanta city City Council Member, Post 1 At Large', 'city-council', 1, false],
      ['Atlanta city City Council Member, Post 2 At Large', 'city-council', 1, false],
      ['Atlanta city City Council Member, Post 3 At Large', 'city-council', 1, false],
      ['Atlanta city City Council President', 'city-council', 1, false],
      ['Atlanta city Mayor', 'mayor', 1, false],
      ...districts,
    ];
    expect(rows(ATLANTA)).toEqual(
      expected.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
  });

  it("Atlanta's council districts fall back to the city", () => {
    // No council-district layer is loaded, so each district is a parent fallback of the city.
    const first = officeTitled(ATLANTA, 'Atlanta city City Council Member, District 1');
    const twelfth = officeTitled(ATLANTA, 'Atlanta city City Council Member, District 12');
    expect(first?.district_key).toBe(`parent_fallback:${ATLANTA}:district-1`);
    expect(twelfth?.district_key).toBe(`parent_fallback:${ATLANTA}:district-12`);
    expect(officeTitled(ATLANTA, 'Atlanta city Mayor')?.district_key).toBe('tiger:place:1304000');
  });

  it('a city without a read charter', () => {
    // Ordinary cities without a read charter take the generic statutory mayor and city-council
    // entries with unknown seat count, odd-year general municipal elections (O.C.G.A. § 21-2-9(c)),
    // and elected_in_part set so staggered seats receive odd-year dates.
    expect(rows(MOUNTAIN_PARK)).toEqual([
      ['Mountain Park city City Council', 'city-council', 1, false],
      ['Mountain Park city Mayor', 'mayor', 1, false],
    ]);
    const council = officeTitled(MOUNTAIN_PARK, 'Mountain Park city City Council');
    expect([council?.term_years, council?.partisan, council?.pay_annual_cents]).toEqual([
      null,
      false,
      null,
    ]);
    const expectedDates: [string, string, string | null][] = [
      ['2025-11-04', 'general', null],
      ['2025-12-02', 'general_runoff', null],
      ['2027-11-02', 'general', null],
      ['2027-11-30', 'general_runoff', null],
      ['2029-11-06', 'general', null],
    ];
    expect(datesOf(MOUNTAIN_PARK, 'Mountain Park city City Council')).toEqual(expectedDates);
    expect(datesOf(MOUNTAIN_PARK, 'Mountain Park city Mayor')).toEqual(expectedDates);
    const councilEntry = fragment.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'city-council');
    expect(councilEntry?.elected_in_part?.value).toBe(true);
    expect(councilEntry?.seat_count_known).toBe(false);
    const mayorEntry = fragment.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'mayor');
    expect(mayorEntry?.elected_in_part?.value).toBe(true);
    expect(mayorEntry?.seat_count_known).toBe(false);
  });

  it('a consolidated government takes its charter mayor and commission', () => {
    // The unified government is a city unit of the base load. Its charter elects a mayor at large
    // (§ 3-101) and ten commissioners from districts (§§ 2-101, 6-201), all nonpartisan (§ 6-104).
    const athens = 'Athens-Clarke County unified government';
    const districts = [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
      `${athens} Commissioner, District ${String(n)}`,
      'city-council',
      1,
      false,
    ]);
    expect(rows(ATHENS_CLARKE)).toEqual([...districts, [`${athens} Mayor`, 'mayor', 1, false]]);
    const mayor = officeTitled(ATHENS_CLARKE, `${athens} Mayor`);
    expect([mayor?.term_years, mayor?.partisan]).toEqual([4, false]);
    // The charter gives no year of a first election (§§ 9-102, 9-105) and the capture holds no
    // result, so no year is known: no election (D-923).
    expect(electionsOf(run, mayor?.slug ?? '')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 27 October 2025 to 30 November 2029. Atlanta elects in 2025 and 2029:
    // Tuesday 4 November 2025 with its runoff on Tuesday 2 December 2025, and Tuesday 6 November
    // 2029 (its runoff, 4 December 2029, is after the window).
    const atlanta: [string, string, null][] = [
      ['2025-11-04', 'general', null],
      ['2025-12-02', 'general_runoff', null],
      ['2029-11-06', 'general', null],
    ];
    expect(datesOf(ATLANTA, 'Atlanta city Mayor')).toEqual(atlanta);
    expect(datesOf(ATLANTA, 'Atlanta city City Council President')).toEqual(atlanta);
    expect(datesOf(ATLANTA, 'Atlanta city City Council Member, Post 2 At Large')).toEqual(atlanta);
    expect(datesOf(ATLANTA, 'Atlanta city City Council Member, District 7')).toEqual(atlanta);
  });

  it('the 2029 election takes the qualifying period and the write-in notice', () => {
    const mayor = officeTitled(ATLANTA, 'Atlanta city Mayor');
    const at = (date: string) =>
      electionsOf(run, mayor?.slug ?? '').find((e) => e.election_date === date)?.source_key ?? '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // 2029: the third Monday in August is 20 August, the Friday after it 24 August; the write-in
    // notice is due seven days later, Friday 31 August. The runoff takes no filing.
    expect(shape(at('2029-11-06'))).toEqual([
      ['nonpartisan', '2029-08-20', '2029-08-24', '16:30'],
      ['write_in', '2029-01-01', '2029-08-31', null],
    ]);
    expect(shape(at('2025-12-02'))).toEqual([]);
  });
});

// The statute pass (D-942): the merged template, data/templates/ga/, expanded with the registered
// module over the same saved units. The governing bodies' powers are read in the Constitution's
// article IX (the governing authority of each municipality: zoning, taxation and the supplementary
// powers), with the Columbus and Macon-Bibb charters for their own levies, Columbus's water fees and
// Macon-Bibb's utility franchises; the mayors' in the consolidated charters (the veto or
// reconsideration of ordinances, and Columbus's police). Expected values are written by hand from
// the fragment and the quoted sections.
type PowerRow = [power: string, relevance: number];

const CONSTITUTION =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0';
const TITLE_36 =
  'https://unicourt.github.io/cic-code-ga/transforms/ga/ocga/r86/gov.ga.ocga.title.36.html';
const ATHENS_CHARTER =
  'https://library.municode.com/ga/athens-clarke_county/codes/code_of_ordinances?nodeId=PTICH';
const COLUMBUS_CHARTER =
  'https://library.municode.com/ga/columbus/codes/code_of_ordinances?nodeId=PTICH';
const MACON_CHARTER =
  'https://library.municode.com/ga/macon-bibb_county/codes/code_of_ordinances?nodeId=PTITHCH';
const MERGED = join(repoRoot(), 'data', 'templates', 'ga');

const GOVERNING_BODY: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 2],
  ['building-energy-codes', 2],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['water-supply-rates', 2],
];
const COLUMBUS_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['building-energy-codes', 2],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['water-supply-rates', 2],
];
const MACON_COMMISSION: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['building-energy-codes', 2],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['water-supply-rates', 2],
  ['utility-rates', 2],
];

/** Every entry of the fragment with a powers list. */
function expectedPowers(): Record<string, readonly PowerRow[]> {
  const out: Record<string, readonly PowerRow[]> = {
    'atlanta-mayor': [['police-jail-budget', 2]],
    'atlanta-council-president': GOVERNING_BODY,
    'atlanta-council-post-1': GOVERNING_BODY,
    'atlanta-council-post-2': GOVERNING_BODY,
    'atlanta-council-post-3': GOVERNING_BODY,
    'atlanta-council-district': GOVERNING_BODY,
    'athens-clarke-mayor': [['zoning-land-use', 2]],
    'athens-clarke-commission-district': GOVERNING_BODY,
    'augusta-richmond-mayor': [['police-jail-budget', 2]],
    'columbus-mayor': [
      ['zoning-land-use', 2],
      ['police-jail-budget', 2],
    ],
    'columbus-council-post-9': COLUMBUS_COUNCIL,
    'columbus-council-post-10': COLUMBUS_COUNCIL,
    'macon-bibb-mayor': [['zoning-land-use', 2]],
    'macon-bibb-commission-district': MACON_COMMISSION,
    'city-council': GOVERNING_BODY,
  };
  for (let n = 1; n <= 10; n += 1) {
    out[`augusta-richmond-commission-district-${String(n)}`] = GOVERNING_BODY;
  }
  for (let n = 1; n <= 8; n += 1) {
    out[`columbus-council-district-${String(n)}`] = COLUMBUS_COUNCIL;
  }
  return out;
}

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

const ZONING_QUOTE =
  'The governing authority of each county and of each municipality may adopt plans and may exercise the power of zoning.';
const ATHENS_VETO_QUOTE =
  'The mayor shall approve or veto the ordinance or resolution within ten (10) business days after adoption, and no ordinance or resolution shall become effective without his or her approval except as provided herein.';

describe('Georgia statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: gaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) throw new Error(key);
    return one;
  }

  /** An office's power rows, as the expansion writes them. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    expect(office, `${unit} ${title}`).toBeDefined();
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === office?.slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows an entry's list gives, in the expansion's shape. */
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
    for (const o of merged.template.template.government_types.flatMap((t) => t.offices)) {
      if (!own.has(o.key) || o.powers.length === 0) continue;
      found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
      for (const p of o.powers) {
        expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
        expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
        expect(
          [CONSTITUTION, TITLE_36, ATHENS_CHARTER, COLUMBUS_CHARTER, MACON_CHARTER].includes(
            p.source_url,
          ),
          `${o.key} ${p.source_url}`,
        ).toBe(true);
      }
    }
    expect(found).toEqual(expectedPowers());

    // Atlanta's council: the Constitution's rows in place of the type's defaults, on a district
    // seat and on the council president alike.
    const district = powerRows(ATLANTA, 'Atlanta city City Council Member, District 4');
    expect(district.map(([power, relevance]) => [power, relevance])).toEqual(
      byPower([...GOVERNING_BODY]),
    );
    expect(district.find(([power]) => power === 'zoning-land-use')).toEqual([
      'zoning-land-use',
      3,
      ZONING_QUOTE,
      CONSTITUTION,
    ]);
    expect(powerRows(ATLANTA, 'Atlanta city City Council President')).toEqual(district);

    // Athens-Clarke: the commission's district seats carry the same rows; the mayor's veto shares
    // every ordinance with the commission, which may override it (§ 2-204(c)).
    const athens = 'Athens-Clarke County unified government';
    expect(powerRows(ATHENS_CLARKE, `${athens} Commissioner, District 7`)).toEqual(
      entryRows('athens-clarke-commission-district'),
    );
    expect(powerRows(ATHENS_CLARKE, `${athens} Mayor`)).toEqual([
      ['zoning-land-use', 2, ATHENS_VETO_QUOTE, ATHENS_CHARTER],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Atlanta's mayor carries O.C.G.A. § 36-81-4's executive-budget authority, replacing the
    // unquoted national defaults.
    expect(entry('atlanta-mayor').powers.map((p) => [p.power, p.relevance, p.source_url])).toEqual([
      ['police-jail-budget', 2, TITLE_36],
    ]);
    expect(powerRows(ATLANTA, 'Atlanta city Mayor')).toEqual(entryRows('atlanta-mayor'));
  });

  it('terms start as the law says', () => {
    // Augusta § 1-29(b)(1), (c) and Macon-Bibb §§ 9(c), 10(b): the first day of January after the
    // election; Columbus § 4-200(1)(B): the first Monday in January after it.
    const january1 = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const [key, citation] of [
      ['augusta-richmond-mayor', 'Augusta-Richmond County Code, Charter § 1-29(c)'],
      [
        'augusta-richmond-commission-district-3',
        'Augusta-Richmond County Code, Charter § 1-29(b)(1)',
      ],
      ['macon-bibb-mayor', 'Macon-Bibb County Charter § 10(b)'],
      ['macon-bibb-commission-district', 'Macon-Bibb County Charter § 9(c)'],
    ] as const) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([january1, citation]);
    }
    const columbus = entry('columbus-mayor').term_start;
    expect([columbus?.value, columbus?.citation, columbus?.source_url]).toEqual([
      { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      'Columbus Charter § 4-200(1)(B)',
      COLUMBUS_CHARTER,
    ]);
    // A mayor elected in 2026 takes office on Monday 4 January 2027 (1 January 2027 is a Friday).
    expect(columbus === null ? null : termStartDate(columbus.value, 2026)).toBe('2027-01-04');
    expect(termStartDate(january1, 2026)).toBe('2027-01-01');
    // Columbus Charter § 3-100(2) starts council terms at the regular meeting within seven days
    // following the first Monday in January (window Jan 1 to Jan 14). Atlanta and Athens-Clarke
    // stay null.
    for (const key of ['columbus-council-district-1', 'columbus-council-post-10']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
        not_after: { kind: 'fixed', month: 1, day: 14, year_offset: 1 },
      });
      expect(entry(key).term_start?.citation, key).toBe('Columbus Charter 3-100(2)');
    }
    for (const key of [
      'atlanta-mayor',
      'atlanta-council-district',
      'athens-clarke-mayor',
      'athens-clarke-commission-district',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
