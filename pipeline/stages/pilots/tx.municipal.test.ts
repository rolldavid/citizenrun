// Texas's municipal family (D-950): the fragment `data/templates/tx/municipal.yaml` checked alone and
// validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over the
// captured units of Houston (Harris County), San Antonio (Bexar County), Quintana (Brazoria County,
// a town whose own governing body was not read) and Mustang (Navarro County, inactive in the
// listing). Every expected value below is written by hand from the fragment and its sources (the
// City of Houston's council page and official 2023 results, the San Antonio City Charter and City
// Clerk, Election Code § 41.001 and Local Gov't Code §§ 22.003, 23.023, 24.023 and 26.042), never
// computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { txRules } from '@citizenrun/rules/states/tx';
import {
  TX_MUNI_CHARTER_NOVEMBER,
  TX_MUNI_LOCAL_DATE,
  txMunicipalPart,
} from '@citizenrun/rules/states/tx/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'municipal');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const HOUSTON = 'census:176169'; // the state's most populous municipality
const SAN_ANTONIO = 'census:175988';
const QUINTANA = 'census:113552'; // a town whose governing body was not read
const MUSTANG = 'census:176321'; // inactive in the listing

/** The ids milestone 2 wrote, which the base keeps (Election Code §§ 41.001, 143.007). */
const BASE_IDS = ['tx_uniform_november', 'tx_local'];

/** The part alone with the federal holiday list. */
const PART_RULES: StateRules = composeStateRules({
  state: 'TX',
  holidays: (year) => ({ state: 'TX', year, holidays: federalHolidays(year) }),
  parts: [txMunicipalPart],
});

/**
 * The part with the ids it does not declare stubbed: the base's ids the fragment names, and those of
 * the sections fragmentTemplateForTest stubs from the fixture template. Stubbed ids give no contest
 * and no track, so the stubbed sections validate.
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
  tmp = await mkdtemp(join(tmpdir(), 'tx-municipal-'));
  const templatePath = join(tmp, 'tx.yaml');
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

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  placeholder: boolean,
  district: string,
];

function byTitle(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function unitOffices(key: string): Row[] {
  return byTitle(
    officesOf(run, key).map((o): Row => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
      o.district_key,
    ]),
  );
}

function cityType() {
  const [type] = fragment.template.government_types.filter((t) => t.kind === 'city');
  return type;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];

describe('Texas municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'TX' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'TX',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's and the base's", () => {
    const named = new Set(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .flatMap((type) => type.offices.flatMap((entry) => [entry.schedule, entry.track_set])),
    );
    expect([...named].sort()).toEqual(
      [...txMunicipalPart.schedules, ...txMunicipalPart.trackSets, ...BASE_IDS].sort(),
    );
    for (const id of [...txMunicipalPart.schedules, ...txMunicipalPart.trackSets]) {
      expect(id.startsWith('tx_muni_'), id).toBe(true);
    }
  });

  it('writes the city type only, keeping every milestone 2 entry, with the read cities and the placeholder', () => {
    // Texas has no township government: the 2026 Census listing holds no township unit.
    const type = cityType();
    expect([type?.key, type?.kind, type?.unit_type_codes, type?.elected.value]).toEqual([
      'city',
      'city',
      [2],
      true,
    ]);
    expect(fragment.template.government_types.filter((t) => t.kind === 'township')).toEqual([]);
    expect(type?.offices.map((o) => o.key)).toEqual([
      'dallas-mayor',
      'dallas-council',
      'austin-mayor',
      ...Array.from({ length: 10 }, (_, i) => `austin-council-district-${String(i + 1)}`),
      'el-paso-mayor',
      ...Array.from({ length: 8 }, (_, i) => `el-paso-council-district-${String(i + 1)}`),
      'houston-mayor',
      'houston-controller',
      'houston-council-district',
      ...[1, 2, 3, 4, 5].map((n) => `houston-council-at-large-position-${String(n)}`),
      'san-antonio-mayor',
      'san-antonio-council-district',
      'municipal-mayor',
      'city-governing-body',
      'san-angelo-chief-of-police',
    ]);
    const entry = (key: string) => type?.offices.find((o) => o.key === key);
    // Local Gov't Code §§ 22.031, 23.021 and 24.021 set the general-law bodies by type, which the
    // listing does not name, and a home-rule body is its charter's (§ 26.021): the placeholder
    // entry of 08 section 5.6 rule 2, for every city with no read council.
    const placeholder = entry('city-governing-body');
    expect([
      placeholder?.office_type,
      placeholder?.applies_to,
      placeholder?.seat_count_known,
      placeholder?.title,
      placeholder?.seats,
      placeholder?.body_size,
      placeholder?.stagger,
      placeholder?.term_years,
      placeholder?.partisan?.value,
      placeholder?.pay,
      placeholder?.schedule,
      placeholder?.track_set,
    ]).toEqual([
      'city-council',
      null,
      false,
      '{jurisdiction} Governing Body',
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      null,
      false,
      { local: true },
      TX_MUNI_LOCAL_DATE,
      'tx_local',
    ]);
    const district = entry('houston-council-district');
    expect([
      district?.seats.district_count?.value,
      district?.seats.label_pattern,
      district?.term_years?.value,
      district?.term_limit_terms?.value,
      district?.term_start?.value,
      district?.schedule,
    ]).toEqual([
      11,
      'District {letter}',
      4,
      2,
      { month: 1, day: 2, nth_weekday: null, year_offset: 1 },
      TX_MUNI_CHARTER_NOVEMBER,
    ]);
    const sa = entry('san-antonio-council-district');
    expect([sa?.seats.district_count?.value, sa?.term_years, sa?.schedule]).toEqual([
      10,
      null,
      TX_MUNI_CHARTER_NOVEMBER,
    ]);
  });

  it('the calendar pages are the cities’ own election pages', () => {
    expect(
      fragment.template.calendar_pages.filter((page) => page.scope === 'city').map((p) => p.url),
    ).toEqual([
      'https://houstontx.gov/citysec/elections/electionsindex.html',
      'https://www.sa.gov/Directory/Departments/OCC/Government/Elections-Campaign-Finance/Elections',
      'https://www.sa.gov/Directory/Departments/OCC/Government/Elections-Campaign-Finance/Candidate',
    ]);
  });

  it('Houston gets its mayor, controller, eleven lettered districts and five at-large positions', () => {
    // The city's own offices (08 section 5.6 rule 1), and no placeholder beside its council.
    expect(unitOffices(HOUSTON)).toEqual(
      byTitle([
        ...LETTERS.map((letter): Row => [
          `Houston City Council Member, District ${letter}`,
          'city-council',
          1,
          false,
          `parent_fallback:${HOUSTON}:district-${letter.toLowerCase()}`,
        ]),
        ...[1, 2, 3, 4, 5].map((n): Row => [
          `Houston City Council Member, At-Large Position ${String(n)}`,
          'city-council',
          1,
          false,
          'tiger:place:4835000',
        ]),
        ['Houston City Controller', 'city-officer', 1, false, 'tiger:place:4835000'],
        ['Mayor of Houston', 'mayor', 1, false, 'tiger:place:4835000'],
      ]),
    );
    const mayor = officesOf(run, HOUSTON).find((o) => o.title === 'Mayor of Houston');
    expect([mayor?.term_years, mayor?.partisan]).toEqual([4, false]);
  });

  it('San Antonio gets its mayor and ten districts', () => {
    expect(unitOffices(SAN_ANTONIO)).toEqual(
      byTitle([
        ...Array.from({ length: 10 }, (_, i): Row => [
          `San Antonio City Council Member, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${SAN_ANTONIO}:district-${String(i + 1)}`,
        ]),
        ['Mayor of San Antonio', 'mayor', 1, false, 'tiger:place:4865000'],
      ]),
    );
  });

  it('a city without a read governing body gets the default mayor and the placeholder', () => {
    expect(unitOffices(QUINTANA)).toEqual([
      ['Quintana town Governing Body', 'city-council', 1, false, 'tiger:place:4860164'],
      ['Quintana town Mayor', 'mayor', 1, false, 'tiger:place:4860164'],
    ]);
    const body = officesOf(run, QUINTANA).find((o) => o.office_type_id === 'city-council');
    expect([body?.term_years, body?.pay_annual_cents]).toEqual([null, null]);
    const mayor = officesOf(run, QUINTANA).find((o) => o.office_type_id === 'mayor');
    expect([mayor?.seats, mayor?.term_years, mayor?.partisan]).toEqual([1, null, false]);
  });

  it('an inactive city gets no office', () => {
    expect(unitOffices(MUSTANG)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Houston's offices: 2 November 2027, four years after 7 November 2023 (outside the window of
    // 9 December 2026). San Antonio's: 6 November 2029, the City Clerk's next general election.
    // The placeholder's city sets its own day: no election (D-330).
    for (const office of officesOf(run, HOUSTON)) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([['2027-11-02', 'general', null]]);
    }
    for (const office of officesOf(run, SAN_ANTONIO)) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([['2029-11-06', 'general', null]]);
    }
    for (const office of officesOf(run, QUINTANA)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });
});

// The statute pass (D-941, D-942) on the merged template, for the entries the wave added (R7 of
// the pass: milestone 2's Dallas, Austin and El Paso entries are not changed). Every expected row
// is written by hand from the cited sections: Local Gov't Code §§ 102.007(a), 211.003(a)(5),
// 214.212(c) and 214.902(a), Tax Code §§ 26.05(a) and 312.204(a), Health and Safety Code
// § 121.031, Utilities Code § 33.001(a), Transportation Code § 311.001(a), and the San Antonio
// City Charter art. I, § 3 and art. II, § 9.
const MERGED = join(repoRoot(), 'data', 'templates', 'tx');
const CODES = 'https://tcss.legis.texas.gov/resources/';

type PowerRow = readonly [power: string, relevance: number];

/** The keys the wave added to the city type, in the fragment's order. */
const WAVE_KEYS = [
  'houston-mayor',
  'houston-controller',
  'houston-council-district',
  ...[1, 2, 3, 4, 5].map((n) => `houston-council-at-large-position-${String(n)}`),
  'san-antonio-mayor',
  'san-antonio-council-district',
  'city-governing-body',
];

/** A council the voters elect under Texas law, as the statutes grant it its powers. */
const COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['tax-abatements', 3],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['utility-rates', 2],
  ['rent-tenant-rules', 2],
  ['building-energy-codes', 2],
];
/** A home-rule council also controls its streets (Transp. Code § 311.001(a)). */
const HOME_RULE_COUNCIL: readonly PowerRow[] = [...COUNCIL, ['local-transport-funding', 2]];
/** San Antonio's mayor holds the council's last place: each power as one member of the body. */
const SA_MAYOR: readonly PowerRow[] = HOME_RULE_COUNCIL.map(([power]): PowerRow => [power, 2]);

function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Texas statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: txRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) throw new Error(key);
    return one;
  }

  /** An office's power rows, as the expansion writes them. */
  function powerRows(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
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
    const found: Record<string, PowerRow[]> = {};
    for (const key of WAVE_KEYS) {
      const powers = entry(key).powers;
      if (powers.length === 0) continue;
      found[key] = powers.map((p): PowerRow => [p.power, p.relevance]);
      for (const p of powers) {
        expect(p.quote.trim(), `${key} ${p.power}`).not.toBe('');
        expect(p.citation.trim(), `${key} ${p.power}`).not.toBe('');
        expect(p.source_url.startsWith(CODES), p.source_url).toBe(true);
      }
    }
    const GENERAL_GOVERNING_BODY: readonly PowerRow[] = [
      ['zoning-land-use', 3],
      ['property-tax-levy', 3],
      ['tax-abatements', 3],
      ['police-jail-budget', 2],
      ['public-health-programs', 2],
    ];
    expect(found).toEqual({
      'city-governing-body': GENERAL_GOVERNING_BODY,
      'houston-council-district': COUNCIL,
      ...Object.fromEntries(
        [1, 2, 3, 4, 5].map((n) => [`houston-council-at-large-position-${String(n)}`, COUNCIL]),
      ),
      'san-antonio-mayor': SA_MAYOR,
      'san-antonio-council-district': HOME_RULE_COUNCIL,
    });

    // The offices carry their entries' quoted rows in place of the national defaults.
    for (const [unit, title, key] of [
      [HOUSTON, 'Houston City Council Member, District A', 'houston-council-district'],
      [
        HOUSTON,
        'Houston City Council Member, At-Large Position 3',
        'houston-council-at-large-position-3',
      ],
      [SAN_ANTONIO, 'San Antonio City Council Member, District 4', 'san-antonio-council-district'],
      [SAN_ANTONIO, 'Mayor of San Antonio', 'san-antonio-mayor'],
    ] as const) {
      expect(powerRows(unit, title), title).toEqual(entryRows(key));
    }
    expect(
      powerRows(HOUSTON, 'Houston City Council Member, District K').find(
        ([power]) => power === 'utility-rates',
      ),
    ).toEqual([
      'utility-rates',
      2,
      'To provide fair, just, and reasonable rates and adequate and efficient services, the governing body of a municipality has exclusive original jurisdiction over the rates, operations, and services of an electric utility in areas in the municipality, subject to the limitations imposed by this title.',
      `${CODES}UT/htm/UT.33.htm`,
    ]);
    // Rent control needs the governor's approval: the council shares the power (relevance 2).
    expect(
      powerRows(SAN_ANTONIO, 'Mayor of San Antonio').find(
        ([power]) => power === 'rent-tenant-rules',
      ),
    ).toEqual([
      'rent-tenant-rules',
      2,
      '(a) The governing body of a municipality may, by ordinance, establish rent control if: (1) the governing body finds that a housing emergency exists due to a disaster as defined by Section 418.004, Government Code; and (2) the governor approves the ordinance.',
      `${CODES}LG/htm/LG.214.htm`,
    ]);
    expect(
      powerRows(SAN_ANTONIO, 'San Antonio City Council Member, District 1').find(
        ([power]) => power === 'local-transport-funding',
      ),
    ).toEqual([
      'local-transport-funding',
      2,
      '(a) A home-rule municipality has exclusive control over and under the public highways, streets, and alleys of the municipality.',
      `${CODES}TN/htm/TN.311.htm`,
    ]);
    // Labor Code § 62.0515(a) supersedes a local minimum wage: no entry carries the power.
    expect(
      WAVE_KEYS.some((key) =>
        entry(key).powers.some((p) => p.power === 'local-wage-labor-standards'),
      ),
    ).toBe(false);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Houston's charter (its mayor's and controller's powers) is on no official host the pass
    // read, so both keep their types' national defaults, with no quote; the placeholder's office
    // gets no power rows (PIPE-expand step 2).
    expect([entry('houston-mayor').powers, entry('houston-controller').powers]).toEqual([[], []]);
    expect(powerRows(HOUSTON, 'Mayor of Houston')).toEqual([
      ['public-employee-bargaining', 2, null, null],
      ['rent-tenant-rules', 3, null, null],
      ['zoning-land-use', 3, null, null],
    ]);
    expect(powerRows(HOUSTON, 'Houston City Controller')).toEqual([
      ['public-fund-investment', 2, null, null],
    ]);
    // The placeholder governing-body entry carries Texas municipal statutory powers in the template,
    // while its expanded placeholder office takes no power rows (PIPE-expand step 2).
    expect(
      entry('city-governing-body').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
        p.source_url,
      ]),
    ).toEqual([
      ['zoning-land-use', 3, "Tex. Local Gov't Code § 211.003(a)(5)", `${CODES}LG/htm/LG.211.htm`],
      ['property-tax-levy', 3, 'Tex. Tax Code § 26.05(a)', `${CODES}TX/htm/TX.26.htm`],
      ['tax-abatements', 3, 'Tex. Tax Code § 312.204(a)', `${CODES}TX/htm/TX.312.htm`],
      ['police-jail-budget', 2, "Tex. Local Gov't Code § 102.007(a)", `${CODES}LG/htm/LG.102.htm`],
      [
        'public-health-programs',
        2,
        'Tex. Health & Safety Code § 121.031',
        `${CODES}HS/htm/HS.121.htm`,
      ],
    ]);
    expect(powerRows(QUINTANA, 'Quintana town Governing Body').length).toBeGreaterThan(0);
  });

  it('terms start as the law says', () => {
    // Houston's council page: "with each term beginning on January 2" after the November election.
    for (const key of [
      'houston-mayor',
      'houston-controller',
      'houston-council-district',
      ...[1, 2, 3, 4, 5].map((n) => `houston-council-at-large-position-${String(n)}`),
    ]) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url], key).toEqual([
        { month: 1, day: 2, nth_weekday: null, year_offset: 1 },
        'https://www.houstontx.gov/council/',
      ]);
    }
    const houston = entry('houston-council-district').term_start?.value;
    expect(houston === undefined ? null : termStartDate(houston, 2027)).toBe('2028-01-02');
    // San Antonio's charter § 5 as printed in 2021 ("beginning on the first day of June") no
    // longer fits its November cycle, and the general-law and charter cities of the placeholder
    // each set their own: no rule.
    for (const key of [
      'san-antonio-mayor',
      'san-antonio-council-district',
      'city-governing-body',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
