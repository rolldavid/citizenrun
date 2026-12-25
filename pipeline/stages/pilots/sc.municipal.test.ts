// South Carolina's municipal family (D-950): the fragment `data/templates/sc/municipal.yaml`
// checked alone and validated, through `fragmentTemplateForTest`, with the family's rules part,
// and expanded over the captured units of Charleston, North Charleston and McClellanville
// (Charleston County) and Columbia (Richland County). Every expected value below is written by
// hand from the fragment and its cited sections (S.C. Code §§ 5-15-20, 5-15-50, 5-31-210,
// 5-31-220) and the cities' own publications, never computed by the code under test. Only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import {
  SC_MUNI_LOCAL_DATE,
  SC_MUNI_LOCAL_FILING,
  scMunicipalPart,
} from '@citizenrun/rules/states/sc/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'municipal');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const CHARLESTON = 'census:174889'; // the state's most populous municipality
const NORTH_CHARLESTON = 'census:174894';
const MCCLELLANVILLE = 'census:174890'; // a town whose council was not read
const COLUMBIA = 'census:174959';

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'SC',
  holidays: (year) => ({ state: 'SC', year, holidays: federalHolidays(year) }),
  parts: [scMunicipalPart],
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
  tmp = await mkdtemp(join(tmpdir(), 'sc-municipal-'));
  const templatePath = join(tmp, 'sc.yaml');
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

function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

function byTitle(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('South Carolina municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'SC' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'SC',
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
      [...scMunicipalPart.schedules, ...scMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('sc_muni_'), id).toBe(true);
    }
  });

  it('writes the municipality type only, with a mayor, the read councils and the council placeholder', () => {
    // South Carolina's general-purpose local governments are counties and municipalities: no
    // township type. Every municipality elects its mayor at large (§ 5-15-20).
    const keys = municipalTypes()[0]?.offices.map((o) => o.key) ?? [];
    expect(keys.slice(0, 6)).toEqual([
      'mayor',
      'charleston-council',
      'charleston-commissioner-of-public-works',
      'north-charleston-council',
      'columbia-council-district',
      'columbia-council-at-large',
    ]);
    expect(keys.at(-1)).toBe('city-council-placeholder');
    expect(keys.length).toBeGreaterThan(7);
    const offices = municipalTypes()[0]?.offices ?? [];
    const entry = (key: string) => offices.find((o) => o.key === key);
    const mayor = entry('mayor');
    expect([
      mayor?.applies_to,
      mayor?.seats.count?.value,
      mayor?.term_years,
      mayor?.partisan,
      mayor?.schedule,
      mayor?.track_set,
    ]).toEqual([null, 1, null, null, SC_MUNI_LOCAL_DATE, SC_MUNI_LOCAL_FILING]);
    // §§ 5-9-20, 5-11-20 and 5-13-20 leave the council's size to the form and the municipality:
    // the placeholder entry of 08 section 5.6 rule 2, for every unit with no read council.
    const placeholder = entry('city-council-placeholder');
    expect([
      placeholder?.office_type,
      placeholder?.applies_to,
      placeholder?.placeholder,
      placeholder?.seats,
      placeholder?.body_size,
      placeholder?.stagger,
      placeholder?.term_years,
      placeholder?.partisan,
      placeholder?.pay,
      placeholder?.schedule,
      placeholder?.track_set,
    ]).toEqual([
      'city-council',
      null,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      null,
      null,
      { local: true },
      SC_MUNI_LOCAL_DATE,
      SC_MUNI_LOCAL_FILING,
    ]);
    // § 5-31-220: three elected commissioners of public works in a city of 50,000 or more, each
    // for six years (§ 5-31-210), serving without compensation.
    const cpw = entry('charleston-commissioner-of-public-works');
    expect([
      cpw?.office_type,
      cpw?.applies_to?.name_pattern,
      cpw?.seats.count?.value,
      cpw?.term_years?.value,
      cpw?.partisan?.value,
      cpw?.pay,
    ]).toEqual([
      'city-officer',
      '^Charleston city$',
      3,
      6,
      false,
      expect.objectContaining({ kind: 'none', amount_cents: 0 }),
    ]);
  });

  it('the calendar pages are the cities’ own election pages', () => {
    expect(
      fragment.template.calendar_pages.filter((page) => page.scope === 'city').map((p) => p.url),
    ).toEqual([
      'https://charleston-sc.gov/3193/2025-Municipal-Election-Information',
      'https://northcharleston.org/government/city_council/election.php',
    ]);
  });

  it('a municipality with a read charter: Charleston', () => {
    // Its mayor, one office per council district on districts drawn from the city (no
    // council-district layer), the commissioners of public works, and no council placeholder.
    expect(unitOffices(CHARLESTON)).toEqual(
      byTitle([
        ...Array.from({ length: 12 }, (_, i): Row => [
          `Charleston city City Council, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${CHARLESTON}:district-${String(i + 1)}`,
        ]),
        [
          'Charleston city Commissioner of Public Works',
          'city-officer',
          3,
          false,
          'tiger:place:4513330',
        ],
        ['Charleston city Mayor', 'mayor', 1, false, 'tiger:place:4513330'],
      ]),
    );
  });

  it('North Charleston gets its ten districts', () => {
    expect(unitOffices(NORTH_CHARLESTON)).toEqual(
      byTitle([
        ...Array.from({ length: 10 }, (_, i): Row => [
          `North Charleston city City Council, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${NORTH_CHARLESTON}:district-${String(i + 1)}`,
        ]),
        ['North Charleston city Mayor', 'mayor', 1, false, 'tiger:place:4550875'],
      ]),
    );
    const district = officesOf(run, NORTH_CHARLESTON).find((o) => o.title.endsWith('District 7'));
    expect([district?.term_years, district?.partisan]).toEqual([4, false]);
  });

  it('Columbia gets its four districts and two at-large seats', () => {
    expect(unitOffices(COLUMBIA)).toEqual(
      byTitle([
        ...[1, 2, 3, 4].map((n): Row => [
          `Columbia city City Council, District ${String(n)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${COLUMBIA}:district-${String(n)}`,
        ]),
        ['Columbia city City Council, At-Large', 'city-council', 2, false, 'tiger:place:4516000'],
        ['Columbia city Mayor', 'mayor', 1, false, 'tiger:place:4516000'],
      ]),
    );
  });

  it('a municipality without a read council gets the placeholder council', () => {
    // Exactly one city-council office from the placeholder entry (PIPE-expand step 2), with every
    // act-on field null, beside the mayor every municipality elects; no step 3 placeholder.
    expect(unitOffices(MCCLELLANVILLE)).toEqual([
      ['McClellanville town Mayor', 'mayor', 1, false, 'tiger:place:4543585'],
      ['McClellanville town Municipal Council', 'city-council', 1, true, 'tiger:place:4543585'],
    ]);
    const council = officesOf(run, MCCLELLANVILLE).find((o) => o.placeholder);
    expect([council?.term_years, council?.partisan, council?.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('elections follow the schedules', () => {
    // Under 2026 Act No. 213, odd-year November towns elect in November 2027 and 2029.
    // Mayors remain on sc_muni_local_date because the 4-year mayoral half-cycle varies by town.
    for (const key of [CHARLESTON, NORTH_CHARLESTON, MCCLELLANVILLE, COLUMBIA]) {
      for (const office of officesOf(run, key)) {
        const dates = electionsOf(run, office.slug).map((e) => e.election_date);
        if (
          office.office_type_id === 'mayor' ||
          office.office_type_id === 'city-officer' ||
          key === NORTH_CHARLESTON
        ) {
          expect(dates, office.title).toEqual([]);
        } else {
          expect(dates, office.title).toEqual(['2027-11-02', '2029-11-06']);
        }
      }
    }
  });
});

// The statute pass (D-941, D-942): the merged template `data/templates/sc` expanded with the
// registered module over the same saved units. Every list below is written by hand from the
// sections the fragment quotes: the council's powers from S.C. Code §§ 6-29-720(A), 5-7-260(3),
// 5-21-140, 5-7-280, 5-7-110 and 5-27-120, the mayor's as a voting member of the council in every
// form (§§ 5-9-30(3), 5-11-30, 5-13-30), and the commissioners' from § 5-31-250. South Carolina has
// no township government, so no township case is written.
const MERGED = join(repoRoot(), 'data', 'templates', 'sc');
const CODE = 'https://www.scstatehouse.gov/code/';
const CH7 = `${CODE}t05c007.php`;
const CH21 = `${CODE}t05c021.php`;
const CH27 = `${CODE}t05c027.php`;
const CH31 = `${CODE}t05c031.php`;
const PLANNING_ACT = `${CODE}t06c029.php`;

type QuotedRow = readonly [
  power: string,
  relevance: number,
  sourceUrl: string | null,
  quote: string | null,
];

function byPower(a: QuotedRow, b: QuotedRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

describe('South Carolina statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: scRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    expect(found, key).toBeDefined();
    return found;
  }

  function quoted(key: string): QuotedRow[] {
    return (entry(key)?.powers ?? [])
      .map((p): QuotedRow => [p.power, p.relevance, p.source_url, p.quote])
      .sort(byPower);
  }

  function rowsOf(slug: string): QuotedRow[] {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): QuotedRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPower);
  }

  function office(unit: string, title: string) {
    const found = officesOf(merged, unit).find((o) => o.title === title);
    expect(found, title).toBeDefined();
    return found;
  }

  const ids = (rows: readonly QuotedRow[]) => rows.map((r) => [r[0], r[1], r[2]]);

  it('statute powers carry their quotes', () => {
    // A council the fragment names: zoning and the levy are the council's to decide; the state
    // sets the building codes (§ 6-9-10) and the county the larger incentives, so those are shared.
    const council = [
      ['building-energy-codes', 2, CH7],
      ['local-transport-funding', 2, CH27],
      ['police-jail-budget', 2, CH7],
      ['property-tax-levy', 3, CH7],
      ['tax-abatements', 2, CH21],
      ['zoning-land-use', 3, PLANNING_ACT],
    ];
    for (const [unit, key, title] of [
      [CHARLESTON, 'charleston-council', 'Charleston city City Council, District 1'],
      [
        NORTH_CHARLESTON,
        'north-charleston-council',
        'North Charleston city City Council, District 7',
      ],
      [COLUMBIA, 'columbia-council-district', 'Columbia city City Council, District 4'],
      [COLUMBIA, 'columbia-council-at-large', 'Columbia city City Council, At-Large'],
    ] as const) {
      const rows = rowsOf(office(unit, title)?.slug ?? '');
      expect(ids(rows), title).toEqual(council);
      expect(rows, title).toEqual(quoted(key));
    }
    const levy = rowsOf(
      office(CHARLESTON, 'Charleston city City Council, District 1')?.slug ?? '',
    ).find((r) => r[0] === 'property-tax-levy');
    expect(levy?.[3]).toBe(
      'Adopt budgets, levy taxes, except as otherwise provided with respect to the property tax levied by adoption of a budget, pursuant to public notice;',
    );

    // Every municipality's mayor holds the council's zoning and levy as one of its members.
    for (const [unit, name] of [
      [CHARLESTON, 'Charleston city'],
      [NORTH_CHARLESTON, 'North Charleston city'],
      [MCCLELLANVILLE, 'McClellanville town'],
      [COLUMBIA, 'Columbia city'],
    ] as const) {
      const rows = rowsOf(office(unit, `${name} Mayor`)?.slug ?? '');
      expect(ids(rows), name).toEqual([
        ['property-tax-levy', 2, CH7],
        ['zoning-land-use', 2, PLANNING_ACT],
      ]);
      expect(rows, name).toEqual(quoted('mayor'));
    }
    expect(quoted('mayor').find((r) => r[0] === 'zoning-land-use')?.[3]).toBe(
      'the governing body of a municipality or county may adopt a zoning ordinance to help implement the comprehensive plan.',
    );

    // Charleston's commissioners of public works set the rates of the water they supply.
    const cpw = rowsOf(
      office(CHARLESTON, 'Charleston city Commissioner of Public Works')?.slug ?? '',
    );
    expect(cpw).toEqual([
      [
        'water-supply-rates',
        3,
        CH31,
        'It may supply and furnish water to citizens of the city or town and also electric, gas or other light and may require payment of such rates, tolls and charges as it may establish for the use of water and light.',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // No municipal office keeps a national default: rent rules are barred to every municipality
    // (§ 27-39-60), and no row is unquoted.
    for (const unit of [CHARLESTON, NORTH_CHARLESTON, MCCLELLANVILLE, COLUMBIA]) {
      for (const o of officesOf(merged, unit)) {
        const rows = rowsOf(o.slug);
        expect(
          rows.filter((r) => r[3] === null || r[0] === 'rent-tenant-rules'),
          o.title,
        ).toEqual([]);
      }
    }
    // The placeholder council keeps its list in the template, for every municipality's council,
    // but its office has no power rows (PIPE-expand step 2).
    expect(ids(quoted('city-council-placeholder'))).toEqual([
      ['building-energy-codes', 2, CH7],
      ['local-transport-funding', 2, CH7],
      ['police-jail-budget', 2, CH7],
      ['property-tax-levy', 3, CH7],
      ['tax-abatements', 2, CH21],
      ['zoning-land-use', 3, PLANNING_ACT],
    ]);
    const placeholder = officesOf(merged, MCCLELLANVILLE).find((o) => o.placeholder);
    expect(placeholder?.office_type_id).toBe('city-council');
    expect(rowsOf(placeholder?.slug ?? '')).toEqual([]);
  });

  it('no municipal term start is fixed by statute', () => {
    // § 5-15-120(B) lets each governing body set by ordinance when its officers' terms begin,
    // so no municipal entry carries a term start.
    const entries = merged.template.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices);
    expect(entries.length).toBe(29);
    expect(entries.filter((o) => o.term_start !== null).map((o) => o.key)).toEqual([]);
  });
});
