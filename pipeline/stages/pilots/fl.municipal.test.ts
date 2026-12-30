// Florida's municipal family (D-950): the fragment `data/templates/fl/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Jacksonville and Baldwin (Duval County), Tampa and Plant City (Hillsborough
// County), Miami and Miami Shores (Miami-Dade County) and Orlando (Orange County). Every expected
// value below is written by hand from the fragment and its cited sources (Art. VIII, § 2(b),
// Fla. Const.; ss. 99.012 and 100.3605, F.S.; the four cities' own publications), never computed by
// the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { flRules } from '@citizenrun/rules/states/fl';
import {
  FL_MUNI_CHARTER,
  FL_MUNI_LOCAL_FILING,
  flMunicipalPart,
} from '@citizenrun/rules/states/fl/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'municipal');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

const JACKSONVILLE = 'census:101942'; // the consolidated government, typed as a city
const BALDWIN = 'census:161618'; // a town whose council was not read
const TAMPA = 'census:161633';
const PLANT_CITY = 'census:194759'; // a city whose council was not read
const MIAMI = 'census:194757';
const MIAMI_SHORES = 'census:161606'; // a village whose council was not read
const ORLANDO = 'census:161665';

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'FL',
  holidays: (year) => ({ state: 'FL', year, holidays: federalHolidays(year) }),
  parts: [flMunicipalPart],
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
  tmp = await mkdtemp(join(tmpdir(), 'fl-municipal-'));
  const templatePath = join(tmp, 'fl.yaml');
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

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

function districts(unit: string, name: string, title: string, labels: readonly number[]): Row[] {
  return labels.map((n): Row => [
    `${name} ${title}, District ${String(n)}`,
    'city-council',
    1,
    false,
    `parent_fallback:${unit}:district-${String(n)}`,
  ]);
}

describe('Florida municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'FL' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'FL',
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
      [...flMunicipalPart.schedules, ...flMunicipalPart.trackSets].sort(),
    );
    expect([...named].sort()).toEqual([FL_MUNI_CHARTER, FL_MUNI_LOCAL_FILING]);
  });

  it('writes the municipality type only, with the read cities and no placeholder entry', () => {
    // Florida's general-purpose local governments are counties and municipalities: no township
    // type. Every entry is narrowed to one city (Art. VIII, § 2(b) leaves the body to the charter).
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
        'Art. VIII, § 2(b), Fla. Const.',
        [
          ['jacksonville-mayor', 'mayor', '^Jacksonville city$'],
          ['jacksonville-council-district', 'city-council', '^Jacksonville city$'],
          ['jacksonville-council-at-large', 'city-council', '^Jacksonville city$'],
          ['miami-mayor', 'mayor', '^Miami city$'],
          ['miami-commission', 'city-council', '^Miami city$'],
          ['tampa-mayor', 'mayor', '^Tampa city$'],
          ['tampa-council-at-large', 'city-council', '^Tampa city$'],
          ['tampa-council-district-4', 'city-council', '^Tampa city$'],
          ['tampa-council-district-5', 'city-council', '^Tampa city$'],
          ['tampa-council-district-6', 'city-council', '^Tampa city$'],
          ['tampa-council-district-7', 'city-council', '^Tampa city$'],
          ['orlando-mayor', 'mayor', '^Orlando city$'],
          ['orlando-commission', 'city-council', '^Orlando city$'],
          ['st-petersburg-mayor', 'mayor', '^St\\. Petersburg city$'],
          ['st-petersburg-council', 'city-council', '^St\\. Petersburg city$'],
          ['municipal-mayor', 'mayor', null],
        ],
      ],
    ]);
    const offices = municipalTypes()[0]?.offices ?? [];
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
    // Term limits only where the city's own publication states one as a number of terms.
    expect(
      offices.map((o) => [o.key, o.term_years?.value ?? null, o.term_limit_terms?.value ?? null]),
    ).toEqual([
      ['jacksonville-mayor', 4, 2],
      ['jacksonville-council-district', 4, null],
      ['jacksonville-council-at-large', 4, null],
      ['miami-mayor', null, null],
      ['miami-commission', 4, null],
      ['tampa-mayor', 4, 2],
      ['tampa-council-at-large', 4, 2],
      ['tampa-council-district-4', 4, 2],
      ['tampa-council-district-5', 4, 2],
      ['tampa-council-district-6', 4, 2],
      ['tampa-council-district-7', 4, 2],
      ['orlando-mayor', 4, null],
      ['orlando-commission', 4, null],
      ['st-petersburg-mayor', 4, 2],
      ['st-petersburg-council', 4, 2],
      ['municipal-mayor', null, null],
    ]);
    // Pay is each city's (set by its charter or ordinance); Jacksonville consolidated city-county
    // elections are unitary partisan elections, the other four named charters are nonpartisan, and
    // the generic municipal-mayor entry holds partisan as null.
    for (const o of offices) {
      const expectedPartisan = o.key.startsWith('jacksonville-')
        ? true
        : o.key === 'municipal-mayor'
          ? null
          : false;
      expect([o.key, o.pay, o.partisan?.value ?? null], o.key).toEqual([
        o.key,
        { local: true },
        expectedPartisan,
      ]);
    }
  });

  it('resign-to-run is a cited restriction', () => {
    // s. 99.012(1)(a) makes every person who exercises municipal power an officer; (3)(a) and
    // (4)(a) require the resignation.
    for (const o of municipalTypes()[0]?.offices ?? []) {
      expect(
        o.job_restrictions.map((r) => [r.kind, r.citation, r.source_url]),
        o.key,
      ).toEqual([
        [
          'resign_to_run',
          's. 99.012(3)(a), F.S.',
          'https://www.flsenate.gov/Laws/Statutes/2026/99.012',
        ],
        [
          'resign_to_run',
          's. 99.012(4)(a), F.S.',
          'https://www.flsenate.gov/Laws/Statutes/2026/99.012',
        ],
      ]);
    }
  });

  it('the calendar pages are the cities’ own election pages', () => {
    expect(
      fragment.template.calendar_pages.filter((page) => page.scope === 'city').map((p) => p.url),
    ).toEqual([
      'https://www.orlando.gov/Our-Government/Records-and-Documents/Election-Information',
      'https://www.miami.gov/My-Government/Elections/Elections-Frequently-Asked-Questions-FAQs',
    ]);
  });

  it('Jacksonville, the consolidated government, takes its mayor and nineteen council seats', () => {
    expect(unitOffices(JACKSONVILLE)).toEqual(
      byTitle([
        ...districts(
          JACKSONVILLE,
          'Jacksonville city',
          'City Council',
          [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
        ),
        [
          'Jacksonville city City Council, At-Large',
          'city-council',
          5,
          false,
          'tiger:place:1235000',
        ],
        ['Jacksonville city Mayor', 'mayor', 1, false, 'tiger:place:1235000'],
      ]),
    );
    const mayor = officesOf(run, JACKSONVILLE).find((o) => o.office_type_id === 'mayor');
    expect([mayor?.term_years, mayor?.term_limit_terms, mayor?.partisan]).toEqual([4, 2, true]);
  });

  it('Miami takes its mayor and five district commissioners', () => {
    expect(unitOffices(MIAMI)).toEqual(
      byTitle([
        ...districts(MIAMI, 'Miami city', 'City Commission', [1, 2, 3, 4, 5]),
        ['Miami city Mayor', 'mayor', 1, false, 'tiger:place:1245000'],
      ]),
    );
  });

  it('Tampa takes its mayor, three at-large seats and Districts 4 to 7', () => {
    expect(unitOffices(TAMPA)).toEqual(
      byTitle([
        ...districts(TAMPA, 'Tampa city', 'City Council', [4, 5, 6, 7]),
        ['Tampa city City Council, At-Large', 'city-council', 3, false, 'tiger:place:1271000'],
        ['Tampa city Mayor', 'mayor', 1, false, 'tiger:place:1271000'],
      ]),
    );
  });

  it('Orlando takes its mayor and six district commissioners', () => {
    expect(unitOffices(ORLANDO)).toEqual(
      byTitle([
        ...districts(ORLANDO, 'Orlando city', 'City Commissioner', [1, 2, 3, 4, 5, 6]),
        ['Orlando city Mayor', 'mayor', 1, false, 'tiger:place:1253000'],
      ]),
    );
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // No entry applies to a municipality whose charter was not read, and the body is its type's
    // only elected body: one placeholder office decided for the unit (PIPE-expand step 3), with
    // the unit's name as its title and every act-on field null.
    for (const [key, name, place] of [
      [BALDWIN, 'Baldwin town', '1203250'],
      [PLANT_CITY, 'Plant City', '1257550'],
      [MIAMI_SHORES, 'Miami Shores village', '1245175'],
    ] as const) {
      expect(unitOffices(key), name).toEqual([
        [name, 'city-council', 1, true, `tiger:place:${place}`],
      ]);
      const office = officesOf(run, key)[0];
      expect(
        [office?.term_years, office?.partisan, office?.pay_annual_cents, office?.body_size],
        name,
      ).toEqual([null, null, null, null]);
    }
  });

  it('elections follow the schedules', () => {
    // Each charter or ordinance sets the municipal election days (s. 100.3605(2)): no office of
    // the family has a computed election (D-330), and a placeholder has none.
    for (const key of [JACKSONVILLE, BALDWIN, TAMPA, PLANT_CITY, MIAMI, MIAMI_SHORES, ORLANDO]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units. Every council power is quoted from the Florida Statutes as the Florida Senate
// publishes them; Orlando's term start from the City of Orlando's own election page, which names
// the City Code section. Every expected value is written by hand from those texts.
describe('Florida statute pass, municipal', () => {
  const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'fl');
  const STATUTES = 'https://www.flsenate.gov/Laws/Statutes/2026/';
  const ORLANDO_ELECTIONS =
    'https://www.orlando.gov/Our-Government/Records-and-Documents/Election-Information';

  type PowerRow = readonly [power: string, relevance: number, citation: string];

  /**
   * A council's seven rows: plan amendments the governing body adopts and the state land planning
   * agency reviews (s. 163.3184), the millage the governing body adopts (s. 200.065), abatements
   * the voters must first authorize (s. 196.1995), local amendments of the state building code
   * (s. 553.73), the police budget a state attorney may challenge (s. 166.241), the impasse the
   * legislative body resolves after the chief executive bargains (s. 447.403) and the charges of a
   * municipal utility, water among them (ss. 180.06(3), 180.13).
   */
  const COUNCIL: readonly PowerRow[] = [
    ['zoning-land-use', 2, 's. 163.3184(3)(c)2., F.S.'],
    ['property-tax-levy', 3, 's. 200.065(2)(c), F.S.'],
    ['tax-abatements', 2, 's. 196.1995(1), F.S.'],
    ['building-energy-codes', 2, 's. 553.73(4)(b), F.S.'],
    ['police-jail-budget', 2, 's. 166.241(5)(a), F.S.'],
    ['public-employee-bargaining', 2, 's. 447.403(4)(d), F.S.'],
    ['water-supply-rates', 2, 's. 180.13(2), F.S.'],
  ];
  const SECTION_PAGE: Readonly<Record<string, string>> = {
    'zoning-land-use': '163.3184',
    'property-tax-levy': '200.065',
    'tax-abatements': '196.1995',
    'building-energy-codes': '553.73',
    'police-jail-budget': '166.241',
    'public-employee-bargaining': '447.403',
    'water-supply-rates': '180.13',
  };
  const COUNCILS = [
    'jacksonville-council-district',
    'jacksonville-council-at-large',
    'miami-commission',
    'tampa-council-at-large',
    'tampa-council-district-4',
    'tampa-council-district-5',
    'tampa-council-district-6',
    'tampa-council-district-7',
    'orlando-commission',
    'st-petersburg-council',
  ] as const;
  const MAYORS = ['jacksonville-mayor', 'miami-mayor', 'tampa-mayor', 'orlando-mayor'] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: flRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's municipal entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) {
      throw new Error(`no municipal entry ${key}`);
    }
    return one;
  }

  /** The power rows of the merged run's office of this unit with this title, sorted by power. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** An entry's powers as the same rows, sorted by power. */
  function entryRows(key: string) {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const powersOf = (key: string): PowerRow[] =>
    mergedEntry(key).powers.map((p): PowerRow => [p.power, p.relevance, p.citation]);

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.government_types.flatMap((t) => t.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    for (const key of COUNCILS) {
      expect(powersOf(key), key).toEqual(COUNCIL);
      for (const power of mergedEntry(key).powers) {
        expect(power.source_url, `${key} ${power.power}`).toBe(
          `${STATUTES}${SECTION_PAGE[power.power] ?? ''}`,
        );
        expect(power.quote.trim(), `${key} ${power.power}`).not.toBe('');
      }
    }
    // Each mayor carries the powers quoted from its city's own official governance publications.
    expect(powersOf('jacksonville-mayor')).toEqual([
      ['police-jail-budget', 2, 'City of Jacksonville, Civics 101'],
    ]);
    expect(powersOf('miami-mayor')).toEqual([
      [
        'zoning-land-use',
        2,
        'City of Miami Charter § 4(g)(5) (City Attorney Opinion 03-015, Exhibit A)',
      ],
      [
        'police-jail-budget',
        2,
        'City of Miami Charter § 4(g)(5) (City Attorney Opinion 03-015, Exhibit A)',
      ],
      [
        'property-tax-levy',
        2,
        'City of Miami Charter § 4(g)(5) (City Attorney Opinion 03-015, Exhibit A)',
      ],
    ]);
    expect(powersOf('tampa-mayor')).toEqual([
      [
        'police-jail-budget',
        2,
        'City of Tampa, Annual Comprehensive Financial Report (2026), Letter of Transmittal',
      ],
    ]);
    expect(powersOf('orlando-mayor')).toEqual([
      [
        'zoning-land-use',
        2,
        'City of Orlando, Bond Disclosure Supplement (FY 2023), Management of the City',
      ],
      [
        'property-tax-levy',
        2,
        'City of Orlando, Bond Disclosure Supplement (FY 2023), Management of the City',
      ],
      [
        'public-employee-bargaining',
        2,
        'City of Orlando, Bond Disclosure Supplement (FY 2023), Management of the City',
      ],
      [
        'police-jail-budget',
        2,
        'City of Orlando, Bond Disclosure Supplement (FY 2023), Management of the City',
      ],
    ]);
    for (const key of MAYORS) {
      for (const power of mergedEntry(key).powers) {
        expect(power.quote.trim(), `${key} ${power.power}`).not.toBe('');
      }
    }

    // Each council office of the saved units carries its entry's rows, quote and page.
    for (const [unit, title, key] of [
      [JACKSONVILLE, 'Jacksonville city City Council, District 3', 'jacksonville-council-district'],
      [JACKSONVILLE, 'Jacksonville city City Council, At-Large', 'jacksonville-council-at-large'],
      [MIAMI, 'Miami city City Commission, District 2', 'miami-commission'],
      [TAMPA, 'Tampa city City Council, At-Large', 'tampa-council-at-large'],
      [TAMPA, 'Tampa city City Council, District 5', 'tampa-council-district-5'],
      [ORLANDO, 'Orlando city City Commissioner, District 4', 'orlando-commission'],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(rows, title).toEqual(entryRows(key));
      expect(rows.length, title).toBe(COUNCIL.length);
    }
    expect(
      powerRows(TAMPA, 'Tampa city City Council, District 6').find(
        (r) => r[0] === 'water-supply-rates',
      ),
    ).toEqual([
      'water-supply-rates',
      2,
      'The city council, or other legislative body of the municipality, by whatever name known, may establish just and equitable rates or charges to be paid to the municipality for the use of the utility by each person, firm or corporation whose premises are served thereby',
      `${STATUTES}180.13`,
    ]);
    expect(
      powerRows(MIAMI, 'Miami city City Commission, District 5').find(
        (r) => r[0] === 'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'Prior to the conclusion of the hearing, the governing body of the taxing authority shall amend the tentative budget as it sees fit, adopt the amended tentative budget, recompute its proposed millage rate, and publicly announce the percent, if any, by which the recomputed proposed millage rate exceeds the rolled-back rate computed pursuant to subsection (1).',
      `${STATUTES}200.065`,
    ]);
    // A placeholder council takes no power row until its city's charter is read (PIPE-expand
    // step 3).
    for (const [unit, name] of [
      [BALDWIN, 'Baldwin town'],
      [PLANT_CITY, 'Plant City'],
      [MIAMI_SHORES, 'Miami Shores village'],
    ] as const) {
      expect(powerRows(unit, name), name).toEqual([]);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    const ids = (unit: string, title: string) => powerRows(unit, title).map((r) => r[0]);
    const council = ids(JACKSONVILLE, 'Jacksonville city City Council, District 9');
    // Not carried: rent controls, which no municipality may adopt (s. 166.043(2)); local wage and
    // benefit standards (s. 218.077(2)(a)); contribution limits (s. 106.08(11)(a)); regulated
    // utilities' rates, public health and street money, which no section read grants a council.
    for (const dropped of [
      'rent-tenant-rules',
      'local-wage-labor-standards',
      'local-campaign-finance',
      'utility-rates',
      'public-health-programs',
      'local-transport-funding',
    ]) {
      expect(defaults.get('city-council')?.has(dropped), dropped).toBe(true);
      expect(council, dropped).not.toContain(dropped);
    }
    // Added beyond the council's defaults: the utility charges the legislative body sets.
    expect(defaults.get('city-council')?.has('water-supply-rates')).toBe(false);
    expect(council).toContain('water-supply-rates');
    // Carried at the statute's relevance: plan amendments go to the state land planning agency.
    expect(defaults.get('city-council')?.get('zoning-land-use')).toBe(3);
    expect(
      powerRows(ORLANDO, 'Orlando city City Commissioner, District 1').find(
        (r) => r[0] === 'zoning-land-use',
      )?.[1],
    ).toBe(2);
    // Each mayor's quoted powers replace its type's unquoted national defaults.
    for (const [unit, title, key] of [
      [JACKSONVILLE, 'Jacksonville city Mayor', 'jacksonville-mayor'],
      [MIAMI, 'Miami city Mayor', 'miami-mayor'],
      [TAMPA, 'Tampa city Mayor', 'tampa-mayor'],
      [ORLANDO, 'Orlando city Mayor', 'orlando-mayor'],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(rows, title).toEqual(entryRows(key));
      expect(
        rows.every((r) => r[2] !== null && r[3] !== null),
        title,
      ).toBe(true);
    }
  });

  it('terms start as the law says', () => {
    // Orlando City Code Sec. 2.01, as the city's election page states it: "Candidates take office
    // (2nd Monday in January)", after the November election of an odd year (Sec. 21.02).
    const secondMonday = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    } as const;
    for (const key of ['orlando-mayor', 'orlando-commission']) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url, start?.quote], key).toEqual([
        secondMonday,
        'Orlando City Code Sec. 2.01',
        ORLANDO_ELECTIONS,
        'Candidates take office (2nd Monday in January)',
      ]);
    }
    // The page's own timeline: the election of November 2, 2027, and office from January 10, 2028.
    expect(termStartDate(secondMonday, 2027)).toBe('2028-01-10');
    expect(termStartDate(secondMonday, 2025)).toBe('2026-01-12');
    // St. Petersburg Council: first Thursday in January (or second Thursday when Jan 1 is Thu).
    const stPeteStart = mergedEntry('st-petersburg-council').term_start;
    expect(stPeteStart?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'thu',
      year_offset: 1,
    });
    expect(stPeteStart === null ? null : termStartDate(stPeteStart.value, 2026)).toBe('2027-01-07');
    expect(stPeteStart === null ? null : termStartDate(stPeteStart.value, 2025)).toBe('2026-01-08');
    // St. Petersburg City Council expands to eight single-member districts (Districts 1-8).
    const stPeteCouncil = mergedEntry('st-petersburg-council');
    expect([
      stPeteCouncil.seats.arrangement,
      stPeteCouncil.seats.district_count?.value,
      stPeteCouncil.seats.label_pattern,
      stPeteCouncil.body_size?.value,
      stPeteCouncil.term_years?.value,
      stPeteCouncil.term_limit_terms?.value,
    ]).toEqual(['by_district', 8, 'District {n}', 8, 4, 2]);
    // No rule read for the other cities: each charter sets its own day (s. 100.3605(2)).
    for (const key of [
      'jacksonville-mayor',
      'jacksonville-council-district',
      'jacksonville-council-at-large',
      'miami-mayor',
      'miami-commission',
      'tampa-mayor',
      'tampa-council-at-large',
      'tampa-council-district-4',
      'tampa-council-district-7',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
