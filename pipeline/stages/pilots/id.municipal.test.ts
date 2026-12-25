// Idaho's municipal family (D-950): the fragment `data/templates/id/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Boise City and Eagle (Ada County), Twin Falls (Twin Falls County, a
// council-manager city) and Warm River (Fremont County, the state's least populous city). Every
// expected value below is written by hand from the fragment and its cited sections (Idaho Code
// 50-402, 50-601, 50-602, 50-701, 50-702, 50-707A, 34-1404, 34-1407, 34-1405A), never computed by
// the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { idRules } from '@citizenrun/rules/states/id';
import {
  ID_MUNI_GENERAL,
  ID_MUNI_NONPARTISAN,
  ID_MUNI_UNANCHORED,
  idMunicipalPart,
} from '@citizenrun/rules/states/id/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BOISE = 'census:162035'; // Boise City city, the state's most populous
const EAGLE = 'census:102376';
const TWIN_FALLS = 'census:207763'; // council-manager: the council elects the mayor (50-809)
const WARM_RIVER = 'census:124661';

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'ID',
  holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
  parts: [idMunicipalPart],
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
  tmp = await mkdtemp(join(tmpdir(), 'id-municipal-'));
  const templatePath = join(tmp, 'id.yaml');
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

function officeOf(key: string, type: string) {
  const found = officesOf(run, key).filter((o) => o.office_type_id === type);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${type} office of ${key}`);
  }
  return only;
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

describe('Idaho municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'ID' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'ID',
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
      [...idMunicipalPart.schedules, ...idMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('id_muni_'), id).toBe(true);
    }
  });

  it('writes the city type only, with a mayor, Boise City by district and the council placeholder', () => {
    // Idaho's municipal corporations are cities (50-101); no township government exists.
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.offices.map((o) => o.key),
      ]),
    ).toEqual([['city', 'city', [2], true, ['mayor', 'boise-city-council', 'city-council']]]);
    const [type] = municipalTypes();
    const [mayor, boise, council] = type?.offices ?? [];
    // 50-601: a term of four years; 50-809: a council-manager city's council elects its mayor.
    expect([
      mayor?.applies_to?.name_pattern,
      mayor?.seats.count?.value,
      mayor?.term_years?.value,
      mayor?.schedule,
      mayor?.track_set,
      mayor?.partisan?.value,
    ]).toEqual(['^(?!Twin Falls city$).*$', 1, 4, ID_MUNI_UNANCHORED, ID_MUNI_NONPARTISAN, false]);
    const pattern = new RegExp(mayor?.applies_to?.name_pattern ?? '');
    expect([pattern.test('Boise City city'), pattern.test('Twin Falls city')]).toEqual([
      true,
      false,
    ]);
    // 50-707A(1): a city of more than 100,000 elects its council by districts; Boise City's six.
    expect([
      boise?.applies_to?.name_pattern,
      boise?.seats.arrangement,
      boise?.seats.district_count?.value,
      boise?.seats.label_pattern,
      boise?.body_size?.value,
      boise?.term_years?.value,
      boise?.schedule,
    ]).toEqual(['^Boise City city$', 'by_district', 6, 'District {n}', 6, 4, ID_MUNI_GENERAL]);
    // 50-701: four or six members, the city's choice; 50-805: five or seven under the
    // council-manager plan. No count is fixed: the placeholder entry of 08 section 5.6 rule 2.
    expect([
      council?.applies_to,
      council?.seat_count_known,
      council?.seats,
      council?.body_size,
      council?.stagger,
      council?.term_years?.value,
      council?.schedule,
      council?.pay,
    ]).toEqual([
      null,
      false,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      4,
      ID_MUNI_GENERAL,
      { local: true },
    ]);
  });

  it('the calendar page is the Secretary of State election calendar', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({ url: 'https://voteidaho.gov/calendar/', scope: 'city' }),
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const cityOffices = (name: string, district: string) => [
      [`${name} Council`, 'city-council', 1, false, district],
      [`${name} Mayor`, 'mayor', 1, false, district],
    ];
    expect(unitOffices(EAGLE)).toEqual(cityOffices('Eagle city', 'tiger:place:1623410'));
    expect(unitOffices(WARM_RIVER)).toEqual(cityOffices('Warm River city', 'tiger:place:1685420'));
    // Twin Falls's council elects the mayor (50-809): only the unsized statutory council.
    expect(unitOffices(TWIN_FALLS)).toEqual([
      ['Twin Falls city Council', 'city-council', 1, false, 'tiger:place:1682810'],
    ]);
    // Boise City: its mayor and one office per council district, on districts drawn from the city
    // (no council-district layer), and no council placeholder beside them.
    expect(unitOffices(BOISE)).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((n) => [
        `Boise City city Council, District ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${BOISE}:district-${String(n)}`,
      ]),
      ['Boise City city Mayor', 'mayor', 1, false, 'tiger:place:1608830'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The general city election is the first
    // Tuesday succeeding the first Monday in November of each odd year (50-402(a)); from 1 July 2025
    // the declaration runs from 8 a.m. on the twelfth Monday to 5 p.m. on the tenth Friday before it
    // (34-1404), and the write-in declaration closes at 5 p.m. on the ninth Friday (34-1407(1)).
    const council = officeOf(EAGLE, 'city-council');
    const rows = electionsOf(run, council.slug).map((e) => [
      e.election_date,
      e.kind,
      ...tracksOf(run, e.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ]);
    expect(rows).toEqual([
      [
        '2025-11-04',
        'general',
        ['nonpartisan', '2025-08-18', '2025-08-29', '17:00'],
        ['write_in', null, '2025-09-05', '17:00'],
      ],
      [
        '2027-11-02',
        'general',
        ['nonpartisan', '2027-08-16', '2027-08-27', '17:00'],
        ['write_in', null, '2027-09-03', '17:00'],
      ],
      [
        '2029-11-06',
        'general',
        ['nonpartisan', '2029-08-20', '2029-08-31', '17:00'],
        ['write_in', null, '2029-09-07', '17:00'],
      ],
    ]);
    // The mayor's four-year term falls in a year each city's history sets (D-923), and a Boise
    // City district's four-year seat in the odd-year cycle its district number sets, which the
    // template cannot give by district: neither has a dated election.
    for (const key of [BOISE, EAGLE, WARM_RIVER]) {
      expect(electionsOf(run, officeOf(key, 'mayor').slug)).toEqual([]);
    }
    for (const office of officesOf(run, BOISE).filter((o) => o.office_type_id === 'city-council')) {
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/id/, expanded with the
// registered module over the same saved units. Each power below is written by hand from the
// section the fragment cites; the quote of each row is the fragment entry's own.
const MERGED = join(repoRoot(), 'data', 'templates', 'id');
const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';
const VETO = `${CODE}Title50/T50CH6/SECT50-611/`;
const ZONING = `${CODE}Title67/T67CH65/SECT67-6511/`;
const LEVY = `${CODE}Title50/T50CH2/SECT50-235/`;
const APPROPRIATION = `${CODE}Title50/T50CH10/SECT50-1003/`;
const BUILDING_CODES = `${CODE}Title39/T39CH41/SECT39-4116/`;
const STREETS = `${CODE}Title50/T50CH3/SECT50-313/`;
const POWER_PLANTS = `${CODE}Title50/T50CH3/SECT50-325/`;
const HOSPITALS = `${CODE}Title50/T50CH3/SECT50-305/`;
const HEALTH = `${CODE}Title50/T50CH3/SECT50-304/`;
const TRANSIT = `${CODE}Title50/T50CH3/SECT50-322/`;
const FRANCHISE_RATES = `${CODE}Title50/T50CH3/SECT50-330/`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * A city council's powers (Title 50 chapters 2, 3 and 10; the zoning act, 67-6511; the building
 * code act, 39-4116).
 */
const COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, ZONING],
  ['property-tax-levy', 3, LEVY],
  ['police-jail-budget', 2, APPROPRIATION],
  ['building-energy-codes', 2, BUILDING_CODES],
  ['local-transport-funding', 2, STREETS],
  ['public-power-governance', 2, POWER_PLANTS],
  ['public-hospital-governance', 2, HOSPITALS],
  ['public-health-programs', 2, HEALTH],
  ['transit-service-fares', 2, TRANSIT],
  ['utility-rates', 2, FRANCHISE_RATES],
];

/**
 * The mayor shares, by the veto of any ordinance the council passes (50-611), the zoning ordinance
 * (67-6511(1)) and the annual appropriation ordinance (50-1003(1)).
 */
const MAYOR_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 2, VETO],
  ['police-jail-budget', 2, VETO],
];

describe('Idaho statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: idRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'city')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  function powerRows(slug: string): PowerRow[] {
    return powersOf(slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? ''])
      .sort(byPower);
  }

  /**
   * The office's rows as [power, relevance, source] in power order, and each row's quote equal to
   * its entry's.
   */
  function expectPowers(
    jurisdictionKey: string,
    title: string,
    entryKey: string,
    expected: readonly PowerRow[],
  ): void {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    expect(powerRows(slug), title).toEqual([...expected].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of powersOf(slug)) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // A mayor of a mayor-council city: the veto of any ordinance (50-611), overridable by one-half
    // plus one of the full council.
    expectPowers(BOISE, 'Boise City city Mayor', 'mayor', MAYOR_POWERS);
    expectPowers(EAGLE, 'Eagle city Mayor', 'mayor', MAYOR_POWERS);
    expect(powersOf(mergedOffice(EAGLE, 'Eagle city Mayor').slug)[0]?.quote).toBe(
      'The mayor shall have power to veto or sign any ordinance passed by the city council; provided, that any ordinance vetoed by the mayor may be passed over his veto by a vote of one-half (1/2) plus one (1) of the members of the full council, notwithstanding the veto',
    );
    // The legislative authority of a city is its council (50-701): each of Boise City's six
    // district offices carries the council's powers.
    for (let n = 1; n <= 6; n += 1) {
      expectPowers(
        BOISE,
        `Boise City city Council, District ${String(n)}`,
        'boise-city-council',
        COUNCIL_POWERS,
      );
    }
    expect(
      powersOf(mergedOffice(BOISE, 'Boise City city Council, District 1').slug).find(
        (p) => p.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe(
      'The city council of each city is hereby empowered to levy taxes for general revenue purposes not to exceed nine-tenths percent (.9%) of the market value for assessment purposes on all taxable property within the limits of the city in any one (1) year',
    );
    // Rent rules, a default of both types, are granted by no section read: no office of the
    // family carries them.
    for (const office of officesOf(merged, BOISE)) {
      expect(
        powersOf(office.slug).map((p) => p.power_id),
        office.title,
      ).not.toContain('rent-tenant-rules');
    }
  });

  it("a placeholder council keeps its entry's powers out of the expansion", () => {
    // Every city but Boise City has the council placeholder (its size each city sets, 50-701 and
    // 50-805): the entry cites the council's powers, and its office carries none (PIPE-expand
    // step 2).
    expect(
      entry('city-council').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual(COUNCIL_POWERS);
    const sorted = (rows: readonly (readonly [string, number, string | null])[]) =>
      [...rows].sort((a, b) => a[0].localeCompare(b[0]));
    expect(
      sorted(
        powersOf(mergedOffice(EAGLE, 'Eagle city Council').slug).map((p) => [
          p.power_id,
          p.relevance,
          p.source_url,
        ]),
      ),
    ).toEqual(sorted(COUNCIL_POWERS));
    expect(
      sorted(
        powersOf(mergedOffice(WARM_RIVER, 'Warm River city Council').slug).map((p) => [
          p.power_id,
          p.relevance,
          p.source_url,
        ]),
      ),
    ).toEqual(sorted(COUNCIL_POWERS));
  });

  it('terms start as the law says: at the first council meeting in January', () => {
    // Idaho Code 50-702 and 50-601 install city officers at the first meeting in January following
    // the election (window Jan 1 to Jan 31 of the following year).
    const janWindow = {
      kind: 'window',
      not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
      not_after: { kind: 'fixed', month: 1, day: 31, year_offset: 1 },
    };
    for (const key of ['mayor', 'boise-city-council', 'city-council']) {
      expect(entry(key).term_start?.value, key).toEqual(janWindow);
      expect(entry(key).term_start?.citation, key).toBe('Idaho Code 50-702, 50-601');
    }
  });
});
