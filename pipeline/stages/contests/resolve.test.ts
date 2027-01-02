import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ncDistrictText } from '../../filings/adapters/nc-sbe/contest-map.ts';
import type { ContestGroup } from './inventory.ts';
import {
  cleanTitle,
  contestTitleWordMismatch,
  foldSeatLabel,
  foldUnitName,
  inventoryKey,
  inventoryOfficeSlug,
  parseInventoryKey,
  placeGroup,
  resolveInventoryContest,
  unitIndex,
} from './resolve.ts';
import type { ContestTitleMismatch, InventoryOfficeRef, UnitIndexEntry } from './resolve.ts';
import { loadLocalContestRules } from './rules.ts';
import type { LocalContestRule } from './rules.ts';

/** A made-up unit of the fixture state ZZ. */
function jurisdiction(
  pid6: string,
  kind: BJurisdiction['kind'],
  name: string,
  active: boolean | null = true,
): BJurisdiction {
  return {
    source_key: `census:${pid6}`,
    kind,
    name,
    state: 'ZZ',
    census_id: pid6,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: active,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

const JURISDICTIONS: readonly BJurisdiction[] = [
  jurisdiction('900001', 'county', 'Fixture County'),
  jurisdiction('900002', 'county', 'Fixture Lake County'),
  jurisdiction('900010', 'city', 'Fixtureville city'),
  jurisdiction('900011', 'city', 'Twinford city'),
  jurisdiction('900012', 'city', 'Twinford town'),
  jurisdiction('900013', 'city', 'Samename city'),
  jurisdiction('900014', 'city', 'Samename town'),
  jurisdiction('900015', 'city', 'Closedburg city', false),
  jurisdiction('900020', 'school_district', 'Fixture County Schools'),
  jurisdiction('900000', 'state', 'Fixture State'),
];

/** The listing's county of each unit, by PID6 (FIPS state 99). */
const LISTING = new Map(
  [
    ['900001', '001'],
    ['900002', '003'],
    ['900010', '001'],
    ['900011', '001'],
    ['900012', '003'],
    ['900013', '001'],
    ['900014', '001'],
    ['900015', '001'],
    ['900020', '001'],
  ].map(([pid6, county]) => [pid6 ?? '', { fips_state: '99', fips_county: county ?? null }]),
);

const UNITS = unitIndex(JURISDICTIONS, LISTING);

function rule(overrides: Partial<LocalContestRule>): LocalContestRule {
  return {
    state: 'ZZ',
    source: 'medsl',
    office_pattern: '^CITY OF (?<unit>.+) COUNCIL$',
    office_type_id: 'city-council',
    unit_kind: 'city',
    unit_from: 'unit',
    strip_words: ['city', 'town'],
    district_from: 'district',
    title: 'Council',
    ...overrides,
  };
}

const COUNCIL = rule({});
const COMMISSION = rule({
  office_pattern: '^COUNTY COMMISSIONER$',
  office_type_id: 'county-commission',
  unit_kind: 'county',
  unit_from: 'county',
  strip_words: [],
  title: 'Commissioner',
});
const SCHOOLS = rule({
  office_pattern: '^(?<unit>.+) BOARD OF EDUCATION$',
  office_type_id: 'school-board',
  unit_kind: 'school_district',
  strip_words: ['county schools', 'county'],
  title: 'Board of Education',
});
const RULES: readonly LocalContestRule[] = [COUNCIL, COMMISSION, SCHOOLS];

function group(overrides: Partial<ContestGroup>): ContestGroup {
  return {
    source: 'medsl',
    electionDate: '2024-11-05',
    kind: 'general',
    special: false,
    officeText: 'CITY OF FIXTUREVILLE COUNCIL',
    districtText: null,
    jurisdictionText: 'FIXTURE',
    countyFips: '99001',
    magnitude: 1,
    sourceUrl: 'https://example.test/medsl',
    rows: 4,
    ...overrides,
  };
}

describe('foldUnitName', () => {
  it('folds as the slugs do: accents, apostrophes and case', () => {
    expect(foldUnitName('Cañon City', [])).toBe('canon city');
    expect(foldUnitName("O'FALLON", [])).toBe('o fallon');
    expect(foldUnitName('O’Fallon city', ['city'])).toBe('o fallon');
    expect(foldUnitName('Saint-José  &  Fixture', [])).toBe('saint jose and fixture');
  });

  it('removes one leading and one trailing kind word, the longest first', () => {
    expect(foldUnitName('City of Fixtureville', ['city of', 'city'])).toBe('fixtureville');
    expect(foldUnitName('Fixture County Schools', ['county', 'county schools', 'schools'])).toBe(
      'fixture',
    );
    expect(foldUnitName('City Fixture City', ['city'])).toBe('fixture');
  });

  it('never removes the whole name', () => {
    expect(foldUnitName('City', ['city'])).toBe('city');
  });
});

describe('unitIndex', () => {
  it('keeps the five unit kinds with their county, sorted by key', () => {
    expect(UNITS.map((u) => u.key)).toEqual([
      'census:900001',
      'census:900002',
      'census:900010',
      'census:900011',
      'census:900012',
      'census:900013',
      'census:900014',
      'census:900015',
      'census:900020',
    ]);
    expect(UNITS.find((u) => u.key === 'census:900012')).toEqual({
      key: 'census:900012',
      kind: 'city',
      name: 'Twinford town',
      folded: 'twinford town',
      countyGeoids: ['99003'],
      active: true,
    });
    expect(UNITS.find((u) => u.key === 'census:900015')?.active).toBe(false);
  });

  it('a unit the listing does not hold has no county', () => {
    expect(unitIndex(JURISDICTIONS).every((u) => u.countyGeoids.length === 0)).toBe(true);
  });
});

describe('placeGroup', () => {
  it('a city named in the office string is placed', () => {
    expect(placeGroup(group({}), RULES, UNITS, 'ZZ')).toEqual({
      key: 'ZZ|census:900010|city-council|all',
      rule: COUNCIL,
      unitKey: 'census:900010',
      label: null,
    });
  });

  it('a ward label is read from the district column', () => {
    const placed = placeGroup(group({ districtText: '  WARD   3 ' }), RULES, UNITS, 'ZZ');
    expect(placed).toMatchObject({ key: 'ZZ|census:900010|city-council|ward-3', label: 'WARD 3' });
    expect(placeGroup(group({ districtText: '004' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|004',
      label: '004',
    });
    expect(placeGroup(group({ districtText: 'AT-LARGE' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|all',
      label: null,
    });
    expect(placeGroup(group({ districtText: 'AT LARGE' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|all',
      label: null,
    });
    expect(placeGroup(group({ districtText: 'CITYWIDE' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|all',
      label: null,
    });
    expect(placeGroup(group({ districtText: 'C' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|c',
      label: 'C',
    });
    expect(placeGroup(group({ districtText: '18TH DISTRICT' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|district-18',
      label: 'DISTRICT 18',
    });
    expect(placeGroup(group({ districtText: 'FIRST WARD' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|ward-1',
      label: 'WARD 1',
    });
    expect(placeGroup(group({ districtText: 'POST 3' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|post-3',
      label: 'POST 3',
    });
    expect(
      placeGroup(group({ districtText: 'WARD 2 POSITION 1' }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({
      key: 'ZZ|census:900010|city-council|ward-2-position-1',
      label: 'WARD 2 POSITION 1',
    });
  });

  it('two units with one name in different counties are told apart by county', () => {
    const office = 'CITY OF TWINFORD COUNCIL';
    expect(
      placeGroup(group({ officeText: office, countyFips: '99003' }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({ unitKey: 'census:900012' });
    expect(
      placeGroup(group({ officeText: office, countyFips: '99001' }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({ unitKey: 'census:900011' });
    expect(
      placeGroup(group({ officeText: office, countyFips: null }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({ reason: 'unit_ambiguous' });
  });

  it('two in one county are ambiguous', () => {
    const contest = group({ officeText: 'CITY OF SAMENAME COUNCIL', countyFips: '99001' });
    expect(placeGroup(contest, RULES, UNITS, 'ZZ')).toEqual({
      group: contest,
      reason: 'unit_ambiguous',
    });
  });

  it('one unit of the name is placed whatever county the row is in', () => {
    // A city that reaches into a second county keeps that county's rows.
    expect(placeGroup(group({ countyFips: '99003' }), RULES, UNITS, 'ZZ')).toMatchObject({
      unitKey: 'census:900010',
    });
  });

  it('an inactive unit or a unit of another kind is not found', () => {
    expect(
      placeGroup(group({ officeText: 'CITY OF CLOSEDBURG COUNCIL' }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({ reason: 'unit_not_found' });
    expect(
      placeGroup(group({ officeText: 'CITY OF FIXTURE LAKE COUNCIL' }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({ reason: 'unit_not_found' });
  });

  it('an unreadable label is refused while mixed-case labels are uppercased and placed', () => {
    expect(placeGroup(group({ districtText: 'NORTH SIDE' }), RULES, UNITS, 'ZZ')).toMatchObject({
      reason: 'label_unreadable',
    });
    expect(placeGroup(group({ districtText: 'Ward 3' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|ward-3',
      label: 'WARD 3',
    });
    expect(placeGroup(group({ districtText: 'District 5' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|district-5',
      label: 'DISTRICT 5',
    });
    expect(placeGroup(group({ districtText: '2nd District' }), RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|city-council|district-2',
      label: 'DISTRICT 2',
    });
    expect(placeGroup(group({ districtText: '1234' }), RULES, UNITS, 'ZZ')).toMatchObject({
      reason: 'label_unreadable',
    });
    expect(
      placeGroup(group({ districtText: 'AT LARGE POSITION 1' }), RULES, UNITS, 'ZZ'),
    ).toMatchObject({
      reason: 'label_unreadable',
    });
    expect(placeGroup(group({ districtText: 'G, AT-LARGE' }), RULES, UNITS, 'ZZ')).toMatchObject({
      reason: 'label_unreadable',
    });
  });

  it('resolves county-prefixed special districts when countyFips is known', () => {
    const waUnits = unitIndex(
      [
        jurisdiction('530001', 'county', 'Skagit County'),
        jurisdiction('530101', 'special_district', 'Skagit County Fire Protection District 3'),
        jurisdiction('530102', 'special_district', 'Skagit County Water District 1'),
      ],
      new Map([
        ['530001', { fips_state: '53', fips_county: '057' }],
        ['530101', { fips_state: '53', fips_county: '057' }],
        ['530102', { fips_state: '53', fips_county: '057' }],
      ]),
    );
    const fireRule = rule({
      state: 'WA',
      source: 'wa-results',
      office_pattern: '^(?<unit>FIRE DISTRICT \\d+) COMMISSIONER (?<seat>\\d+)$',
      office_type_id: 'fire-district-board',
      unit_kind: 'special_district',
      unit_from: 'unit',
      strip_words: ['fire protection district'],
      district_from: 'seat',
      title: 'Commissioner',
    });
    const waterRule = rule({
      state: 'WA',
      source: 'wa-results',
      office_pattern: '^(?<unit>Water District \\d+) Commissioner$',
      office_type_id: 'water-district-board',
      unit_kind: 'special_district',
      unit_from: 'unit',
      strip_words: [],
      district_from: 'none',
      title: 'Commissioner',
    });
    expect(
      placeGroup(
        group({
          source: 'wa-results',
          officeText: 'FIRE DISTRICT 3 COMMISSIONER 1',
          districtText: null,
          countyFips: '53057',
        }),
        [fireRule, waterRule],
        waUnits,
        'WA',
      ),
    ).toMatchObject({
      key: 'WA|census:530101|fire-district-board|1',
      unitKey: 'census:530101',
      label: '1',
    });
    expect(
      placeGroup(
        group({
          source: 'wa-results',
          officeText: 'Water District 1 Commissioner',
          districtText: null,
          countyFips: '53057',
        }),
        [fireRule, waterRule],
        waUnits,
        'WA',
      ),
    ).toMatchObject({
      key: 'WA|census:530102|water-district-board|all',
      unitKey: 'census:530102',
    });
  });

  it('falls back between city and township units in New England states such as CT', () => {
    const ctUnits = unitIndex(
      [
        jurisdiction('090010', 'township', 'Greenwich town'),
        jurisdiction('090020', 'city', 'Hartford city'),
      ],
      new Map([
        ['090010', { fips_state: '09', fips_county: '001' }],
        ['090020', { fips_state: '09', fips_county: '003' }],
      ]),
    );
    const cityRule = rule({
      state: 'CT',
      source: 'ct-sots-results',
      office_pattern: '^Selectman$',
      office_type_id: 'township-board',
      unit_kind: 'city',
      unit_from: 'jurisdiction_name',
      strip_words: ['city'],
      district_from: 'none',
      title: 'Selectman',
    });
    const townshipRule = rule({
      state: 'CT',
      source: 'ct-sots-results',
      office_pattern: '^Mayor$',
      office_type_id: 'mayor',
      unit_kind: 'township',
      unit_from: 'jurisdiction_name',
      strip_words: ['town'],
      district_from: 'none',
      title: 'Mayor',
    });
    expect(
      placeGroup(
        group({
          source: 'ct-sots-results',
          officeText: 'Selectman',
          jurisdictionText: 'Greenwich',
          countyFips: '09001',
        }),
        [cityRule, townshipRule],
        ctUnits,
        'CT',
      ),
    ).toMatchObject({
      key: 'CT|census:090010|township-board|all',
      unitKey: 'census:090010',
    });
    expect(
      placeGroup(
        group({
          source: 'ct-sots-results',
          officeText: 'Mayor',
          jurisdictionText: 'Hartford',
          countyFips: '09003',
        }),
        [cityRule, townshipRule],
        ctUnits,
        'CT',
      ),
    ).toMatchObject({
      key: 'CT|census:090020|mayor|all',
      unitKey: 'census:090020',
    });
  });

  it('a generic role word alone is not placed', () => {
    expect(placeGroup(group({ officeText: 'COUNCIL MEMBER' }), RULES, UNITS, 'ZZ')).toMatchObject({
      reason: 'no_rule',
    });
    // A rule reading the unit from the place column places nothing when the column is empty.
    const byPlace = rule({ office_pattern: '^COUNCIL MEMBER$', unit_from: 'jurisdiction_name' });
    expect(
      placeGroup(
        group({ officeText: 'COUNCIL MEMBER', jurisdictionText: null }),
        [byPlace],
        UNITS,
        'ZZ',
      ),
    ).toMatchObject({ reason: 'unit_not_found' });
  });

  it('only a rule of the state and source applies, and the first that matches', () => {
    expect(placeGroup(group({}), RULES, UNITS, 'YY')).toMatchObject({ reason: 'no_rule' });
    expect(placeGroup(group({ source: 'zz-results' }), RULES, UNITS, 'ZZ')).toMatchObject({
      reason: 'no_rule',
    });
    const first = rule({ office_type_id: 'mayor', district_from: 'none' });
    expect(placeGroup(group({}), [first, COUNCIL], UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900010|mayor|all',
    });
  });

  it('the county code names the county', () => {
    const contest = group({ officeText: 'COUNTY COMMISSIONER', districtText: '002' });
    expect(placeGroup(contest, RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900001|county-commission|002',
    });
    expect(placeGroup({ ...contest, countyFips: null }, RULES, UNITS, 'ZZ')).toMatchObject({
      reason: 'unit_not_found',
    });
  });

  it('a school system is found with its kind words stripped on both sides', () => {
    const contest = group({ officeText: 'FIXTURE COUNTY BOARD OF EDUCATION', districtText: '001' });
    expect(placeGroup(contest, RULES, UNITS, 'ZZ')).toMatchObject({
      key: 'ZZ|census:900020|school-board|001',
    });
  });

  it('a rule may name its unit outright', () => {
    const named = rule({ office_pattern: '^FIXTURE BOARD$', unit_key: 'census:900010' });
    expect(placeGroup(group({ officeText: 'FIXTURE BOARD' }), [named], UNITS, 'ZZ')).toMatchObject({
      unitKey: 'census:900010',
    });
    const wrongKind = rule({ office_pattern: '^FIXTURE BOARD$', unit_key: 'census:900001' });
    expect(
      placeGroup(group({ officeText: 'FIXTURE BOARD' }), [wrongKind], UNITS, 'ZZ'),
    ).toMatchObject({ reason: 'unit_not_found' });
  });

  it('a label may come from a group of the pattern', () => {
    const seat = rule({
      office_pattern: '^CITY OF (?<unit>.+) COUNCIL SEAT (?<seat>\\d+)$',
      district_from: 'seat',
    });
    expect(
      placeGroup(group({ officeText: 'CITY OF FIXTUREVILLE COUNCIL SEAT 2' }), [seat], UNITS, 'ZZ'),
    ).toMatchObject({ key: 'ZZ|census:900010|city-council|2', label: '2' });
  });
});

describe('inventory keys', () => {
  it('round-trip through their parts', () => {
    const key = inventoryKey('ZZ', 'census:900010', 'city-council', 'WARD 3');
    expect(key).toBe('ZZ|census:900010|city-council|ward-3');
    expect(parseInventoryKey(key)).toEqual({
      state: 'ZZ',
      unitKey: 'census:900010',
      officeTypeId: 'city-council',
      label: 'ward-3',
    });
    expect(parseInventoryKey('ZZ|census:900010|city-council')).toBeNull();
  });
});

function office(overrides: Partial<InventoryOfficeRef> & { slug: string }): InventoryOfficeRef {
  return {
    identity: `census:900010|council|tiger:place:9900010`,
    jurisdiction_key: 'census:900010',
    office_type_id: 'city-council',
    district_key: 'tiger:place:9900010',
    ...overrides,
  };
}

describe('inventoryOfficeSlug', () => {
  it('inventoryOfficeSlug finds the stage 4 office by identity, then the template office by unit, type and label', () => {
    const key = 'ZZ|census:900010|city-council|003';
    const own = office({ slug: 'zz-fixtureville-council-3', identity: `contest:${key}` });
    const ward = office({
      slug: 'zz-fixtureville-council-district-3',
      identity: 'census:900010|council|parent_fallback:census:900010:district-3',
      district_key: 'parent_fallback:census:900010:district-3',
    });
    const other = office({
      slug: 'zz-fixtureville-council-district-4',
      identity: 'census:900010|council|parent_fallback:census:900010:district-4',
      district_key: 'parent_fallback:census:900010:district-4',
    });
    expect(inventoryOfficeSlug(key, [ward, other, own])).toBe('zz-fixtureville-council-3');
    expect(inventoryOfficeSlug(key, [ward, other])).toBe('zz-fixtureville-council-district-3');
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|ward-3', [ward, other])).toBe(
      'zz-fixtureville-council-district-3',
    );
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|005', [ward, other])).toBeNull();
    expect(inventoryOfficeSlug('ZZ|census:900010|mayor|all', [ward, other])).toBeNull();
  });

  it('a commissioners court seat on its precinct is the seat of the precinct’s number', () => {
    const seats = [1, 2].map((n) =>
      office({
        slug: `zz-fixture-county-commissioner-precinct-${String(n)}`,
        identity: `census:900001|county-commissioner-precinct-${String(n)}|parent_fallback:census:900001:precinct-${String(n)}`,
        jurisdiction_key: 'census:900001',
        office_type_id: 'county-commission',
        district_key: `parent_fallback:census:900001:precinct-${String(n)}`,
      }),
    );
    expect(inventoryOfficeSlug('ZZ|census:900001|county-commission|2', seats)).toBe(
      'zz-fixture-county-commissioner-precinct-2',
    );
    expect(inventoryOfficeSlug('ZZ|census:900001|county-commission|3', seats)).toBeNull();
    expect(inventoryOfficeSlug('ZZ|census:900001|county-commission|all', seats)).toBeNull();
  });

  it('a ward district and a title label name the seat too', () => {
    const ward = office({ slug: 'zz-ward-2', district_key: 'ward:9900010:ward-2' });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|002', [ward])).toBe('zz-ward-2');
    const titled = [1, 2].map((n) =>
      office({
        slug: `zz-election-commissioner-${String(n)}`,
        identity: `census:900001|election-commissioner-district-${String(n)}|tiger:county:99001`,
        jurisdiction_key: 'census:900001',
        office_type_id: 'county-clerk',
        district_key: 'tiger:county:99001',
        title: `Fixture County Election Commissioner, District ${String(n)}`,
      }),
    );
    expect(inventoryOfficeSlug('ZZ|census:900001|county-clerk|002', titled)).toBe(
      'zz-election-commissioner-2',
    );
    // With no title the two seats cannot be told apart.
    expect(
      inventoryOfficeSlug(
        'ZZ|census:900001|county-clerk|002',
        titled.map((ref) => ({ ...ref, title: null })),
      ),
    ).toBeNull();
  });

  it('the whole unit is the office on the unit’s own district, and several are none', () => {
    const atLarge = office({ slug: 'zz-fixtureville-council' });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|all', [atLarge])).toBe(
      'zz-fixtureville-council',
    );
    const second = office({
      slug: 'zz-fixtureville-council-2',
      identity: 'census:900010|council-b|x',
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|all', [atLarge, second])).toBeNull();
  });

  it('several offices of one unit, type and seat are told apart by the rule’s title', () => {
    const clerk = office({
      slug: 'zz-fixture-township-clerk',
      identity: 'census:900010|township-clerk|x',
      office_type_id: 'township-officer',
      title: 'Fixture township Clerk',
    });
    const treasurer = office({
      slug: 'zz-fixture-township-treasurer',
      identity: 'census:900010|township-treasurer|x',
      office_type_id: 'township-officer',
      title: 'Fixture township Treasurer',
    });
    const key = 'ZZ|census:900010|township-officer|all';
    expect(inventoryOfficeSlug(key, [clerk, treasurer])).toBeNull();
    expect(
      inventoryOfficeSlug(key, [clerk, treasurer], { text: 'Treasurer', required: false }),
    ).toBe('zz-fixture-township-treasurer');
    // A title neither ends with, or one that several end with, tells none apart.
    expect(
      inventoryOfficeSlug(key, [clerk, treasurer], { text: 'Supervisor', required: false }),
    ).toBeNull();
    expect(
      inventoryOfficeSlug(key, [clerk, { ...treasurer, title: 'Fixture township Deputy Clerk' }], {
        text: 'Clerk',
        required: false,
      }),
    ).toBeNull();
    // The one office is the office, unless the rule requires its title and it has another.
    expect(inventoryOfficeSlug(key, [clerk], { text: 'Trustee', required: false })).toBe(
      'zz-fixture-township-clerk',
    );
    expect(inventoryOfficeSlug(key, [clerk], { text: 'Trustee', required: true })).toBeNull();
    expect(inventoryOfficeSlug(key, [clerk], { text: 'Clerk', required: true })).toBe(
      'zz-fixture-township-clerk',
    );
    // New England titles put the jurisdiction after a comma (`Registrar of voters, Avon town`).
    const registrar = office({
      slug: 'zz-fixture-registrar',
      identity: 'census:900010|registrar|x',
      office_type_id: 'township-officer',
      title: 'Registrar of voters, Fixture town',
    });
    const townClerk = office({
      slug: 'zz-fixture-clerk',
      identity: 'census:900010|clerk|x',
      office_type_id: 'township-officer',
      title: 'Town clerk, Fixture town',
    });
    expect(
      inventoryOfficeSlug(key, [registrar, townClerk], {
        text: 'Registrar of voters',
        required: true,
      }),
    ).toBe('zz-fixture-registrar');
    // Exact prefix before the comma only: `Town Council member` never matches `Town Council member at large`.
    const atLargeCouncil = office({
      slug: 'zz-at-large',
      identity: 'census:900010|at-large|x',
      office_type_id: 'city-council',
      title: 'Town Council member at large, Fixture town',
    });
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-council|all', [atLargeCouncil], {
        text: 'Town Council member',
        required: true,
      }),
    ).toBeNull();
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-council|all', [atLargeCouncil], {
        text: 'Town Council member at large',
        required: true,
      }),
    ).toBe('zz-at-large');
  });

  it('matches a placeholder-marked board only when its size is known and voters elect it', () => {
    const electedKnownSize = office({
      slug: 'zz-fixtureville',
      identity: 'census:900010|placeholder|tiger:place:9900010',
      placeholder: false,
      seat_count_known: true,
      chosen_by: 'elected',
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|all', [electedKnownSize])).toBe(
      'zz-fixtureville',
    );
    // When only the whole board exists, At Large, Ward 1, and 001 all resolve to the board.
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|at-large', [electedKnownSize])).toBe(
      'zz-fixtureville',
    );
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|ward-1', [electedKnownSize])).toBe(
      'zz-fixtureville',
    );
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|001', [electedKnownSize])).toBe(
      'zz-fixtureville',
    );
    // Once a per-seat office exists on the board, numbered contests do not fall back to the whole board.
    const ward2 = office({
      slug: 'zz-fixtureville-ward-2',
      identity: 'census:900010|council|parent_fallback:census:900010:ward-2',
      district_key: 'parent_fallback:census:900010:ward-2',
    });
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-council|ward-1', [electedKnownSize, ward2]),
    ).toBeNull();

    const electedInPartKnownSize = office({
      slug: 'zz-fixtureville-part',
      identity: 'census:900010|placeholder|tiger:place:9900010',
      placeholder: false,
      seat_count_known: true,
      chosen_by: 'elected_in_part',
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|all', [electedInPartKnownSize])).toBe(
      'zz-fixtureville-part',
    );

    // Still-placeholder or unknown-size boards are always refused even when marked elected.
    for (const unsized of [
      office({
        slug: 'zz-fixtureville-placeholder-true',
        identity: 'census:900010|placeholder|tiger:place:9900010',
        placeholder: true,
        seat_count_known: false,
        chosen_by: 'elected',
      }),
      office({
        slug: 'zz-fixtureville-placeholder-only',
        identity: 'census:900010|placeholder|tiger:place:9900010',
        placeholder: true,
        chosen_by: 'elected',
      }),
      office({
        slug: 'zz-fixtureville-unsized',
        identity: 'census:900010|placeholder|tiger:place:9900010',
        placeholder: false,
        seat_count_known: false,
        chosen_by: 'elected',
      }),
      office({
        slug: 'zz-fixtureville-no-meta',
        identity: 'census:900010|placeholder|tiger:place:9900010',
      }),
    ]) {
      expect(
        inventoryOfficeSlug('ZZ|census:900010|city-council|all', [unsized]),
        unsized.slug,
      ).toBeNull();
    }

    // Appointed, non-elected, or unknown-selection boards must never take an election winner.
    for (const chosen_by of [
      'appointed',
      'not_elected',
      'landowners',
      'unknown',
      null,
      undefined,
    ]) {
      const nonElected = office({
        slug: 'zz-fixtureville-appointed',
        identity: 'census:900010|placeholder|tiger:place:9900010',
        placeholder: false,
        seat_count_known: true,
        ...(chosen_by !== undefined ? { chosen_by } : {}),
      });
      expect(
        inventoryOfficeSlug('ZZ|census:900010|city-council|all', [nonElected]),
        String(chosen_by),
      ).toBeNull();
    }
  });
});

describe('resolveInventoryContest', () => {
  const offices = [office({ slug: 'zz-fixtureville-council' })];

  it('gives the key and the office slug', () => {
    expect(
      resolveInventoryContest(group({}), { rules: RULES, units: UNITS, offices, state: 'ZZ' }),
    ).toEqual({ officeSlug: 'zz-fixtureville-council', key: 'ZZ|census:900010|city-council|all' });
  });

  it('a placed contest with no office says so, and an unplaced one gives its reason', () => {
    expect(
      resolveInventoryContest(group({ districtText: '001' }), {
        rules: RULES,
        units: UNITS,
        offices,
        state: 'ZZ',
      }),
    ).toEqual({ reason: 'no_office' });
    expect(
      resolveInventoryContest(group({ officeText: 'FIXTURE QUESTION 1' }), {
        rules: RULES,
        units: UNITS,
        offices,
        state: 'ZZ',
      }),
    ).toMatchObject({ reason: 'no_rule' });
  });

  it('normalises abbreviated, ordinal, compound, mixed-case, and whole-unit seat labels while refusing ambiguous or malformed ones', () => {
    for (const [raw, expectedKey, expectedLabel] of [
      ['DIST. 3', 'ZZ|census:900010|city-council|district-3', 'DISTRICT 3'],
      ['Dist. 3', 'ZZ|census:900010|city-council|district-3', 'DISTRICT 3'],
      ['POS. 2', 'ZZ|census:900010|city-council|position-2', 'POSITION 2'],
      ['DIV. 4', 'ZZ|census:900010|city-council|division-4', 'DIVISION 4'],
      ['PCT. 2', 'ZZ|census:900010|city-council|precinct-2', 'PRECINCT 2'],
      ['DISTRICT NO. 3', 'ZZ|census:900010|city-council|district-3', 'DISTRICT 3'],
      ['POSITION #2', 'ZZ|census:900010|city-council|position-2', 'POSITION 2'],
      ['SUBDISTRICT A', 'ZZ|census:900010|city-council|subdistrict-a', 'SUBDISTRICT A'],
      ['GROUP 1', 'ZZ|census:900010|city-council|group-1', 'GROUP 1'],
      ['TRUSTEE AREA 4', 'ZZ|census:900010|city-council|trustee-area-4', 'TRUSTEE AREA 4'],
      ['Trustee Area 4', 'ZZ|census:900010|city-council|trustee-area-4', 'TRUSTEE AREA 4'],
      ['SECOND POSITION', 'ZZ|census:900010|city-council|position-2', 'POSITION 2'],
      ['THIRD DIVISION', 'ZZ|census:900010|city-council|division-3', 'DIVISION 3'],
      [
        'WARD 2, POSITION 1',
        'ZZ|census:900010|city-council|ward-2-position-1',
        'WARD 2 POSITION 1',
      ],
      [
        'DIST. 3, POS. 2',
        'ZZ|census:900010|city-council|district-3-position-2',
        'DISTRICT 3 POSITION 2',
      ],
      ['TOWNWIDE', 'ZZ|census:900010|city-council|all', null],
      ['DISTRICT-WIDE', 'ZZ|census:900010|city-council|all', null],
      ['BOROUGHWIDE', 'ZZ|census:900010|city-council|all', null],
      ['VILLAGEWIDE', 'ZZ|census:900010|city-council|all', null],
      ['PARISH-WIDE', 'ZZ|census:900010|city-council|all', null],
    ] as const) {
      expect(placeGroup(group({ districtText: raw }), RULES, UNITS, 'ZZ'), raw).toMatchObject({
        key: expectedKey,
        label: expectedLabel,
      });
    }
    // Trustee Area seat tokens match by-district template offices cleanly.
    const trusteeOffice = office({
      slug: 'zz-area-4',
      district_key: 'parent_fallback:census:900010:trustee-area-4',
    });
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-council|trustee-area-4', [trusteeOffice]),
    ).toBe('zz-area-4');
    // Malformed and ambiguous labels remain unreadable.
    for (const bad of ['DISTRICT 12345', 'NORTH SIDE', 'DOWNTOWN CORE']) {
      expect(placeGroup(group({ districtText: bad }), RULES, UNITS, 'ZZ'), bad).toMatchObject({
        reason: 'label_unreadable',
      });
    }
  });

  it('strips leading zeros from numeric seat labels so District 01 and District 1 share one key', () => {
    for (const [padded, plain, expectedKey, expectedLabel] of [
      ['DISTRICT 01', 'DISTRICT 1', 'ZZ|census:900010|city-council|district-1', 'DISTRICT 1'],
      ['District 01', 'District 1', 'ZZ|census:900010|city-council|district-1', 'DISTRICT 1'],
      ['DISTRICT 009', 'DISTRICT 9', 'ZZ|census:900010|city-council|district-9', 'DISTRICT 9'],
      ['WARD 02', 'WARD 2', 'ZZ|census:900010|city-council|ward-2', 'WARD 2'],
      ['SEAT 03', 'SEAT 3', 'ZZ|census:900010|city-council|seat-3', 'SEAT 3'],
      ['PRECINCT 04', 'PRECINCT 4', 'ZZ|census:900010|city-council|precinct-4', 'PRECINCT 4'],
      ['POST 05', 'POST 5', 'ZZ|census:900010|city-council|post-5', 'POST 5'],
      ['POSITION 06', 'POSITION 6', 'ZZ|census:900010|city-council|position-6', 'POSITION 6'],
      ['DIST. 07', 'DISTRICT 7', 'ZZ|census:900010|city-council|district-7', 'DISTRICT 7'],
      [
        'WARD 02, POSITION 01',
        'WARD 2 POSITION 1',
        'ZZ|census:900010|city-council|ward-2-position-1',
        'WARD 2 POSITION 1',
      ],
      ['01ST DISTRICT', '1ST DISTRICT', 'ZZ|census:900010|city-council|district-1', 'DISTRICT 1'],
    ] as const) {
      const fromPadded = placeGroup(group({ districtText: padded }), RULES, UNITS, 'ZZ');
      const fromPlain = placeGroup(group({ districtText: plain }), RULES, UNITS, 'ZZ');
      expect(fromPadded, padded).toMatchObject({ key: expectedKey, label: expectedLabel });
      expect(fromPlain, plain).toMatchObject({ key: expectedKey, label: expectedLabel });
      expect(fromPadded).toEqual(fromPlain);
    }
  });

  it('parses cardinal, ordinal, and named directional wards cleanly', () => {
    // All eight directional wards (such as Winston-Salem) plus hyphenated/spaced variants.
    for (const [raw, expectedKey, expectedLabel] of [
      ['NORTH WARD', 'ZZ|census:900010|city-council|north-ward', 'NORTH WARD'],
      ['NORTHEAST WARD', 'ZZ|census:900010|city-council|northeast-ward', 'NORTHEAST WARD'],
      ['North-East Ward', 'ZZ|census:900010|city-council|northeast-ward', 'NORTHEAST WARD'],
      ['North East Ward', 'ZZ|census:900010|city-council|northeast-ward', 'NORTHEAST WARD'],
      ['EAST WARD', 'ZZ|census:900010|city-council|east-ward', 'EAST WARD'],
      ['WARD EAST', 'ZZ|census:900010|city-council|east-ward', 'EAST WARD'],
      ['SOUTHEAST WARD', 'ZZ|census:900010|city-council|southeast-ward', 'SOUTHEAST WARD'],
      ['SOUTH WARD', 'ZZ|census:900010|city-council|south-ward', 'SOUTH WARD'],
      ['SOUTHWEST WARD', 'ZZ|census:900010|city-council|southwest-ward', 'SOUTHWEST WARD'],
      ['WEST WARD', 'ZZ|census:900010|city-council|west-ward', 'WEST WARD'],
      ['NORTHWEST WARD', 'ZZ|census:900010|city-council|northwest-ward', 'NORTHWEST WARD'],
      ['CENTRAL WARD', 'ZZ|census:900010|city-council|central-ward', 'CENTRAL WARD'],
      ['EAST END', 'ZZ|census:900010|city-council|east-end', 'EAST END'],
      ['WEST END', 'ZZ|census:900010|city-council|west-end', 'WEST END'],
      ['FIRST WARD', 'ZZ|census:900010|city-council|ward-1', 'WARD 1'],
      ['WARD ONE', 'ZZ|census:900010|city-council|ward-1', 'WARD 1'],
      ['WARD THREE', 'ZZ|census:900010|city-council|ward-3', 'WARD 3'],
      ['DISTRICT FOUR', 'ZZ|census:900010|city-council|district-4', 'DISTRICT 4'],
    ] as const) {
      expect(placeGroup(group({ districtText: raw }), RULES, UNITS, 'ZZ'), raw).toMatchObject({
        key: expectedKey,
        label: expectedLabel,
      });
    }
    const namedWardOffice = office({
      slug: 'zz-fixtureville-east-ward',
      title: 'Fixtureville City Council, East Ward',
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|east-ward', [namedWardOffice])).toBe(
      'zz-fixtureville-east-ward',
    );
  });

  it('places full NC contest titles for directional, cardinal, ordinal, end, and at-large-ward seats without colliding Henderson seats', async () => {
    const ncRules = await loadLocalContestRules();
    const ncUnits = unitIndex([
      { ...jurisdiction('370101', 'city', 'Winston-Salem city'), state: 'NC' },
      { ...jurisdiction('370102', 'city', 'Lincolnton city'), state: 'NC' },
      { ...jurisdiction('370103', 'city', 'Edenton town'), state: 'NC' },
      { ...jurisdiction('370104', 'city', 'Henderson city'), state: 'NC' },
      { ...jurisdiction('370105', 'city', 'Belhaven town'), state: 'NC' },
      { ...jurisdiction('370106', 'city', 'Mount Airy city'), state: 'NC' },
      { ...jurisdiction('370107', 'city', 'Badin town'), state: 'NC' },
      { ...jurisdiction('370108', 'city', 'Lake Waccamaw town'), state: 'NC' },
    ]);
    const placeNc = (contestTitle: string) =>
      placeGroup(
        group({
          source: 'nc-enrs',
          officeText: contestTitle,
          districtText: ncDistrictText(contestTitle),
          countyFips: null,
        }),
        ncRules,
        ncUnits,
        'NC',
      );
    // All eight Winston-Salem directional wards place as distinct ward keys.
    for (const [ward, expectedSlug] of [
      ['NORTH WARD', 'north-ward'],
      ['NORTHEAST WARD', 'northeast-ward'],
      ['EAST WARD', 'east-ward'],
      ['SOUTHEAST WARD', 'southeast-ward'],
      ['SOUTH WARD', 'south-ward'],
      ['SOUTHWEST WARD', 'southwest-ward'],
      ['WEST WARD', 'west-ward'],
      ['NORTHWEST WARD', 'northwest-ward'],
    ] as const) {
      expect(placeNc(`CITY OF WINSTON-SALEM CITY COUNCIL ${ward}`), ward).toMatchObject({
        key: `NC|census:370101|city-council|${expectedSlug}`,
        label: ward,
      });
    }
    // Lincolnton cardinal-word wards (including 5-letter THREE).
    for (const [word, num] of [
      ['ONE', '1'],
      ['TWO', '2'],
      ['THREE', '3'],
      ['FOUR', '4'],
    ] as const) {
      expect(placeNc(`CITY OF LINCOLNTON COUNCILMAN WARD ${word}`), word).toMatchObject({
        key: `NC|census:370102|city-council|ward-${num}`,
        label: `WARD ${num}`,
      });
    }
    expect(placeNc('TOWN OF EDENTON COUNCILMAN FIRST WARD')).toMatchObject({
      key: 'NC|census:370103|city-council|ward-1',
      label: 'WARD 1',
    });
    expect(placeNc('TOWN OF BELHAVEN ALDERMAN EAST END')).toMatchObject({
      key: 'NC|census:370105|city-council|east-end',
      label: 'EAST END',
    });
    expect(placeNc('CITY OF MOUNT AIRY BOARD OF COMMISSIONERS NORTH WARD')).toMatchObject({
      key: 'NC|census:370106|city-council|north-ward',
      label: 'NORTH WARD',
    });
    expect(placeNc('TOWN OF BADIN COUNCIL EAST WARD')).toMatchObject({
      key: 'NC|census:370107|city-council|east-ward',
      label: 'EAST WARD',
    });
    expect(placeNc('TOWN OF LAKE WACCAMAW BOARD OF COMMISSIONERS EAST WARD')).toMatchObject({
      key: 'NC|census:370108|city-council|east-ward',
      label: 'EAST WARD',
    });
    // Henderson: 1ST WARD and AT-LARGE 1ST WARD remain two distinct seats.
    const hendersonWard = placeNc('CITY OF HENDERSON ALDERMAN 1ST WARD');
    const hendersonAtLargeWard = placeNc('CITY OF HENDERSON ALDERMAN AT-LARGE 1ST WARD');
    expect(hendersonWard).toMatchObject({
      key: 'NC|census:370104|city-council|ward-1',
      label: 'WARD 1',
    });
    expect(hendersonAtLargeWard).toMatchObject({
      key: 'NC|census:370104|city-council|at-large-ward-1',
      label: 'AT-LARGE WARD 1',
    });
  });

  it('resolves both bare number and DISTRICT n keys to a single joined contest office', () => {
    const bareOffice = office({
      slug: 'zz-fixtureville-council-003',
      identity: 'contest:ZZ|census:900010|city-council|003',
      district_key: 'parent_fallback:census:900010:003',
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|district-3', [bareOffice])).toBe(
      'zz-fixtureville-council-003',
    );
    const labelledOffice = office({
      slug: 'zz-fixtureville-council-district-3',
      identity: 'contest:ZZ|census:900010|city-council|district-3',
      district_key: 'parent_fallback:census:900010:district-3',
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|003', [labelledOffice])).toBe(
      'zz-fixtureville-council-district-3',
    );
    // Distinct explicit kinds (ward vs seat) never falsely alias each other.
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-council|seat-3', [labelledOffice]),
    ).toBeNull();
    // Padded and unpadded contest office keys of the same seat kind resolve to one office,
    // while distinct numbers (1 vs 10) and distinct kinds (ward vs district) stay apart.
    const paddedCountySeat = office({
      slug: 'nc-mecklenburg-county-board-of-commissioners-district-04',
      identity: 'contest:NC|census:370119|county-commission|district-04',
      jurisdiction_key: 'census:370119',
      office_type_id: 'county-commission',
      district_key: 'parent_fallback:census:370119:district-04',
    });
    const districtOne = office({
      slug: 'nc-mecklenburg-county-board-of-commissioners-district-1',
      identity: 'contest:NC|census:370119|county-commission|district-1',
      jurisdiction_key: 'census:370119',
      office_type_id: 'county-commission',
      district_key: 'parent_fallback:census:370119:district-1',
    });
    expect(
      inventoryOfficeSlug('NC|census:370119|county-commission|district-4', [
        paddedCountySeat,
        districtOne,
      ]),
    ).toBe('nc-mecklenburg-county-board-of-commissioners-district-04');
    expect(
      inventoryOfficeSlug('NC|census:370119|county-commission|ward-4', [
        paddedCountySeat,
        districtOne,
      ]),
    ).toBeNull();
    expect(
      inventoryOfficeSlug('NC|census:370119|county-commission|district-10', [
        paddedCountySeat,
        districtOne,
      ]),
    ).toBeNull();
  });

  it('folds leading zeros in seat labels across councils and county boards while keeping District 1/10 and Ward 4/District 4 apart', async () => {
    expect(foldSeatLabel('District 04')).toBe('DISTRICT 4');
    expect(foldSeatLabel('District 4')).toBe('DISTRICT 4');
    expect(foldSeatLabel('Ward 02')).toBe('WARD 2');
    expect(foldSeatLabel('Seat 03')).toBe('SEAT 3');
    expect(foldSeatLabel('District 01A')).toBe('DISTRICT 1A');
    expect(foldSeatLabel('District 01 Seat 02')).toBe('DISTRICT 1 SEAT 2');
    expect(foldSeatLabel('District 10')).toBe('DISTRICT 10');
    expect(foldSeatLabel('District 10')).not.toBe(foldSeatLabel('District 1'));
    expect(foldSeatLabel('Ward 4')).not.toBe(foldSeatLabel('District 4'));

    const ncRules = await loadLocalContestRules();
    const ncUnits = unitIndex([
      { ...jurisdiction('370119', 'county', 'Mecklenburg County'), state: 'NC' },
      { ...jurisdiction('370201', 'city', 'Fayetteville city'), state: 'NC' },
    ]);
    const placeNc = (contestTitle: string) =>
      placeGroup(
        group({
          source: 'nc-enrs',
          officeText: contestTitle,
          districtText: ncDistrictText(contestTitle),
          countyFips: null,
        }),
        ncRules,
        ncUnits,
        'NC',
      );
    // County board: DISTRICT 04 and DISTRICT 4 collapse into one canonical key.
    expect(placeNc('MECKLENBURG COUNTY BOARD OF COMMISSIONERS DISTRICT 04')).toEqual(
      placeNc('MECKLENBURG COUNTY BOARD OF COMMISSIONERS DISTRICT 4'),
    );
    expect(placeNc('MECKLENBURG COUNTY BOARD OF COMMISSIONERS DISTRICT 01')).not.toEqual(
      placeNc('MECKLENBURG COUNTY BOARD OF COMMISSIONERS DISTRICT 10'),
    );
    // City council: DISTRICT 04 and DISTRICT 4 collapse, while WARD 4 stays apart from DISTRICT 4.
    expect(placeNc('CITY OF FAYETTEVILLE CITY COUNCIL DISTRICT 04')).toEqual(
      placeNc('CITY OF FAYETTEVILLE CITY COUNCIL DISTRICT 4'),
    );
    expect(placeNc('CITY OF FAYETTEVILLE CITY COUNCIL WARD 04')).not.toEqual(
      placeNc('CITY OF FAYETTEVILLE CITY COUNCIL DISTRICT 04'),
    );
  });

  it('falls through to a later rule only on unit_not_found, never on unit_ambiguous or label_unreadable', () => {
    const townshipRule = rule({
      office_pattern: '^(?<unit>.+?) COUNCIL$',
      office_type_id: 'township-board',
      unit_kind: 'township',
      unit_from: 'unit',
      strip_words: ['township'],
      district_from: 'district',
      title: 'Board',
    });
    const cityRule = rule({
      office_pattern: '^(?<unit>.+?) COUNCIL$',
      office_type_id: 'city-council',
      unit_kind: 'city',
      unit_from: 'unit',
      strip_words: ['city of', 'city', 'town'],
      district_from: 'district',
      title: 'Council',
    });
    const twpUnit: UnitIndexEntry = {
      key: 'census:900099',
      kind: 'township',
      name: 'Meadowbrook township',
      folded: foldUnitName('Meadowbrook township', []),
      countyGeoids: ['99001'],
      active: true,
    };
    // City rule matches regex but finds no city; falls through to township rule.
    expect(
      placeGroup(
        group({ officeText: 'MEADOWBROOK COUNCIL', districtText: null }),
        [cityRule, townshipRule],
        [...UNITS, twpUnit],
        'ZZ',
      ),
    ).toMatchObject({ key: 'ZZ|census:900099|township-board|all' });
    // Ambiguous city stops immediately and does not fall through to township rule.
    expect(
      placeGroup(
        group({ officeText: 'TWINFORD COUNCIL', countyFips: null, districtText: null }),
        [cityRule, townshipRule],
        [
          ...UNITS,
          {
            ...twpUnit,
            key: 'census:900098',
            name: 'Twinford township',
            folded: 'twinford township',
          },
        ],
        'ZZ',
      ),
    ).toMatchObject({ reason: 'unit_ambiguous' });
    // Unreadable label on a matched city stops immediately and does not fall through.
    expect(
      placeGroup(
        group({ officeText: 'FIXTUREVILLE COUNCIL', districtText: 'NORTH SIDE' }),
        [cityRule, { ...townshipRule, unit_kind: 'city', district_from: 'none' }],
        UNITS,
        'ZZ',
      ),
    ).toMatchObject({ reason: 'label_unreadable' });
  });

  it('cleans Louisiana justice of the peace and constable ballot labels and resolves consolidated parishes', () => {
    const laJpRule = rule({
      state: 'LA',
      source: 'la-results',
      office_pattern: '^Justices?(?:\\(s\\))? of the Peace$',
      office_type_id: 'justice-of-the-peace',
      unit_kind: 'county',
      unit_from: 'jurisdiction_name',
      strip_words: ['parish'],
      district_from: 'district',
      title: 'Justice of the Peace',
    });
    const laConstableRule = rule({
      state: 'LA',
      source: 'la-results',
      office_pattern: '^Constable(?:\\(s\\))?$',
      office_type_id: 'county-row-other',
      unit_kind: 'county',
      unit_from: 'jurisdiction_name',
      strip_words: ['parish'],
      district_from: 'district',
      title: 'Constable',
      match_title: true,
    });
    const laUnits: readonly UnitIndexEntry[] = [
      {
        key: 'census:105701',
        kind: 'county',
        name: 'Ascension Parish',
        folded: 'ascension parish',
        countyGeoids: ['22005'],
        active: true,
      },
      {
        key: 'census:166054',
        kind: 'city',
        name: 'Baton Rouge city',
        folded: 'baton rouge city',
        countyGeoids: ['22033'],
        active: true,
      },
    ];
    expect(
      placeGroup(
        group({
          source: 'la-results',
          officeText: 'Justice(s) of the Peace',
          districtText: '1st Justice Court (2 to be elected)',
          jurisdictionText: 'Ascension',
        }),
        [laJpRule, laConstableRule],
        laUnits,
        'LA',
      ),
    ).toMatchObject({
      key: 'LA|census:105701|justice-of-the-peace|district-1',
      label: 'DISTRICT 1',
    });
    expect(
      placeGroup(
        group({
          source: 'la-results',
          officeText: 'Constable',
          districtText: 'JOP Ward 2, District 1',
          jurisdictionText: 'East Baton Rouge',
        }),
        [laJpRule, laConstableRule],
        laUnits,
        'LA',
      ),
    ).toMatchObject({
      key: 'LA|census:166054|county-row-other|ward-2-district-1',
      label: 'WARD 2, DISTRICT 1',
    });
  });

  it('reports role-word mismatches without refusing the match', () => {
    expect(
      contestTitleWordMismatch('CORNING TOWN COUNCIL MEMBER', 'Corning town Supervisor'),
    ).toEqual({
      contestRole: 'council',
      officeRole: 'supervisor',
    });
    expect(
      contestTitleWordMismatch('CORNING TOWN COUNCIL MEMBER', 'Corning town Council'),
    ).toBeNull();
    expect(
      contestTitleWordMismatch('ADAMS COUNTY CLERK', 'Adams County Clerk-Recorder'),
    ).toBeNull();
    expect(contestTitleWordMismatch('ADAMS COUNTY RECORDER', 'Adams County Clerk')).toBeNull();
    expect(contestTitleWordMismatch('FIXTURE TOWN BOARD', 'Fixture town Supervisor')).toBeNull();

    const wrongTarget = office({
      slug: 'zz-fixtureville-supervisor',
      identity: 'census:900010|town-supervisor|tiger:cousub:9900100001',
      office_type_id: 'city-council',
      title: 'Fixtureville Supervisor',
    });
    const reported: ContestTitleMismatch[] = [];
    const resolved = resolveInventoryContest(group({}), {
      rules: RULES,
      units: UNITS,
      offices: [wrongTarget],
      state: 'ZZ',
      onTitleMismatch: (m) => reported.push(m),
    });
    expect(resolved).toEqual({
      officeSlug: 'zz-fixtureville-supervisor',
      key: 'ZZ|census:900010|city-council|all',
      titleMismatch: {
        contestRole: 'council',
        officeRole: 'supervisor',
        contestText: 'CITY OF FIXTUREVILLE COUNCIL',
        officeTitle: 'Fixtureville Supervisor',
        officeSlug: 'zz-fixtureville-supervisor',
        key: 'ZZ|census:900010|city-council|all',
      },
    });
    expect(reported).toHaveLength(1);
  });

  it('refuses a namesake district in another county on a county-scoped result file unless the district crosses the county line', () => {
    const orRule = rule({
      state: 'OR',
      source: 'or-county-results',
      office_pattern: '^(?<unit>.+?) DIRECTOR$',
      office_type_id: 'fire-district-board',
      unit_kind: 'special_district',
      unit_from: 'unit',
      strip_words: [],
      district_from: 'none',
      title: 'Director',
    });
    const orUnits: readonly UnitIndexEntry[] = [
      {
        key: 'census:410001',
        kind: 'county',
        name: 'Columbia County',
        folded: foldUnitName('Columbia County', []),
        countyGeoids: ['41009'],
        active: true,
      },
      {
        key: 'census:410002',
        kind: 'county',
        name: 'Wasco County',
        folded: foldUnitName('Wasco County', []),
        countyGeoids: ['41065'],
        active: true,
      },
      {
        key: 'census:410500',
        kind: 'special_district',
        name: 'Columbia Rural Fire Protection District',
        folded: foldUnitName('Columbia Rural Fire Protection District', []),
        countyGeoids: ['41065'],
        active: true,
      },
      {
        key: 'census:410501',
        kind: 'special_district',
        name: 'Borderline Rural Fire Protection District',
        folded: foldUnitName('Borderline Rural Fire Protection District', []),
        countyGeoids: ['41009', '41065'],
        active: true,
      },
    ];

    // Columbia County (41009) file must NOT match Wasco County's (41065) namesake fire district.
    expect(
      placeGroup(
        group({
          source: 'or-county-results',
          officeText: 'COLUMBIA RURAL FIRE PROTECTION DISTRICT DIRECTOR',
          jurisdictionText: 'Columbia County',
          countyFips: '41009',
          countyScoped: true,
        }),
        [orRule],
        orUnits,
        'OR',
      ),
    ).toMatchObject({ reason: 'unit_not_found' });

    // Wasco County (41065) file matches its own district normally.
    expect(
      placeGroup(
        group({
          source: 'or-county-results',
          officeText: 'COLUMBIA RURAL FIRE PROTECTION DISTRICT DIRECTOR',
          jurisdictionText: 'Wasco County',
          countyFips: '41065',
          countyScoped: true,
        }),
        [orRule],
        orUnits,
        'OR',
      ),
    ).toMatchObject({ unitKey: 'census:410500' });

    // A cross-county district (41009 + 41065) IS accepted from either participating county.
    expect(
      placeGroup(
        group({
          source: 'or-county-results',
          officeText: 'BORDERLINE RURAL FIRE PROTECTION DISTRICT DIRECTOR',
          jurisdictionText: 'Columbia County',
          countyFips: '41009',
          countyScoped: true,
        }),
        [orRule],
        orUnits,
        'OR',
      ),
    ).toMatchObject({ unitKey: 'census:410501' });
  });

  it('places Kansas compound letter/precinct/subdistrict seat labels and Water District / Community College variants', () => {
    const ksRules: readonly LocalContestRule[] = [
      rule({
        state: 'KS',
        source: 'ks-local-results',
        office_pattern: '^USD (?<usd>\\d{3})(?: \\([^)]*\\))? - Board of Education$',
        office_type_id: 'school-board',
        unit_kind: 'school_district',
        unit_from: 'usd',
        strip_words: [],
        district_from: 'district',
        title: 'Board of Education',
      }),
      rule({
        state: 'KS',
        source: 'ks-local-results',
        office_pattern: '^(?<unit>.+) - City Council$',
        office_type_id: 'city-council',
        unit_kind: 'city',
        unit_from: 'unit',
        strip_words: [],
        district_from: 'district',
        title: 'City Council',
      }),
      rule({
        state: 'KS',
        source: 'ks-local-results',
        office_pattern: '^(?<unit>.+Community (?:Junior )?College) - Board of Trustees$',
        office_type_id: 'community-college-board',
        unit_kind: 'school_district',
        unit_from: 'unit',
        strip_words: ['district'],
        district_from: 'district',
        title: 'Board of Trustees',
      }),
      rule({
        state: 'KS',
        source: 'ks-local-results',
        office_pattern: '^(?<unit>.+) - Water District Board$',
        office_type_id: 'water-district-board',
        unit_kind: 'special_district',
        unit_from: 'unit',
        strip_words: [],
        district_from: 'district',
        title: 'Board Member',
      }),
    ];
    const ksUnits: readonly UnitIndexEntry[] = [
      {
        key: 'census:213436',
        kind: 'school_district',
        name: 'Caney Valley Unified School District 436',
        folded: foldUnitName('Caney Valley Unified School District 436', []),
        countyGeoids: ['20125'],
        active: true,
      },
      {
        key: 'census:164800',
        kind: 'city',
        name: 'Osawatomie city',
        folded: foldUnitName('Osawatomie city', []),
        countyGeoids: ['20121'],
        active: true,
      },
      {
        key: 'census:210341',
        kind: 'school_district',
        name: 'Butler County Community College',
        folded: foldUnitName('Butler County Community College', []),
        countyGeoids: ['20015'],
        active: true,
      },
      {
        key: 'census:105315',
        kind: 'school_district',
        name: 'Kansas City Community College District',
        folded: foldUnitName('Kansas City Community College District', []),
        countyGeoids: ['20209'],
        active: true,
      },
      {
        key: 'census:148355',
        kind: 'special_district',
        name: 'Water District No. 1 of Johnson County',
        folded: foldUnitName('Water District No. 1 of Johnson County', []),
        countyGeoids: ['20091'],
        active: true,
      },
    ];

    expect(
      placeGroup(
        group({
          source: 'ks-local-results',
          officeText: 'USD 436 (Caney Valley) - Board of Education',
          districtText: 'District B Position 5',
          jurisdictionText: null,
          countyFips: null,
        }),
        ksRules,
        ksUnits,
        'KS',
      ),
    ).toMatchObject({
      key: 'KS|census:213436|school-board|district-b-position-5',
      label: 'DISTRICT B POSITION 5',
    });

    expect(
      placeGroup(
        group({
          source: 'ks-local-results',
          officeText: 'Osawatomie - City Council',
          districtText: 'Precinct 2 Position 2',
          jurisdictionText: 'Miami County',
          countyFips: '20121',
        }),
        ksRules,
        ksUnits,
        'KS',
      ),
    ).toMatchObject({
      key: 'KS|census:164800|city-council|precinct-2-position-2',
      label: 'PRECINCT 2 POSITION 2',
    });

    expect(
      placeGroup(
        group({
          source: 'ks-local-results',
          officeText: 'Butler Community College - Board of Trustees',
          districtText: 'District 1 Position 4',
          jurisdictionText: null,
          countyFips: null,
        }),
        ksRules,
        ksUnits,
        'KS',
      ),
    ).toMatchObject({
      key: 'KS|census:210341|community-college-board|district-1-position-4',
      unitKey: 'census:210341',
    });

    expect(
      placeGroup(
        group({
          source: 'ks-local-results',
          officeText: 'Kansas City KS Community College - Board of Trustees',
          districtText: null,
          jurisdictionText: null,
          countyFips: null,
        }),
        ksRules,
        ksUnits,
        'KS',
      ),
    ).toMatchObject({
      key: 'KS|census:105315|community-college-board|all',
      unitKey: 'census:105315',
    });

    expect(
      placeGroup(
        group({
          source: 'ks-local-results',
          officeText: 'Water District 1 of Johnson County - Water District Board',
          districtText: 'Position 3',
          jurisdictionText: null,
          countyFips: null,
        }),
        ksRules,
        ksUnits,
        'KS',
      ),
    ).toMatchObject({
      key: 'KS|census:148355|water-district-board|position-3',
      unitKey: 'census:148355',
    });
  });

  it('places CT City/Town Council on both consolidated cities and towns without city/town conflict', () => {
    const ctCouncilRule: LocalContestRule = {
      state: 'CT',
      source: 'ct-sots-results',
      office_pattern: '^(?:City|City/Town) Council$',
      office_type_id: 'city-council',
      unit_kind: 'city',
      unit_from: 'jurisdiction_name',
      strip_words: ['city'],
      district_from: 'none',
      title: 'Legislative body',
    };
    const ctUnits: UnitIndexEntry[] = [
      {
        key: 'census:161442',
        kind: 'city',
        name: 'New Britain city',
        folded: foldUnitName('New Britain city', []),
        countyGeoids: ['09003'],
        active: true,
      },
      {
        key: 'census:161468',
        kind: 'township',
        name: 'Glastonbury town',
        folded: foldUnitName('Glastonbury town', []),
        countyGeoids: ['09003'],
        active: true,
      },
    ];

    expect(
      placeGroup(
        group({
          source: 'ct-sots-results',
          officeText: 'City/Town Council',
          jurisdictionText: 'New Britain',
          countyFips: null,
        }),
        [ctCouncilRule],
        ctUnits,
        'CT',
      ),
    ).toMatchObject({ unitKey: 'census:161442', rule: { office_type_id: 'city-council' } });

    expect(
      placeGroup(
        group({
          source: 'ct-sots-results',
          officeText: 'City/Town Council',
          jurisdictionText: 'Glastonbury',
          countyFips: null,
        }),
        [ctCouncilRule],
        ctUnits,
        'CT',
      ),
    ).toMatchObject({ unitKey: 'census:161468', rule: { office_type_id: 'city-council' } });
  });

  it('uses five-part inventory keys and role-qualified slugs for match_title city-officer rules', () => {
    const clerkRule = rule({
      state: 'ZZ',
      source: 'medsl',
      office_pattern: '^CITY CLERK$',
      office_type_id: 'city-officer',
      unit_kind: 'city',
      unit_from: 'jurisdiction_name',
      strip_words: ['city'],
      district_from: 'none',
      title: 'City Clerk',
      match_title: true,
    });
    const treasurerRule = rule({
      state: 'ZZ',
      source: 'medsl',
      office_pattern: '^CITY TREASURER$',
      office_type_id: 'city-officer',
      unit_kind: 'city',
      unit_from: 'jurisdiction_name',
      strip_words: ['city'],
      district_from: 'none',
      title: 'City Treasurer',
      match_title: true,
    });
    const attorneyRule = rule({
      state: 'ZZ',
      source: 'medsl',
      office_pattern: '^CITY ATTORNEY$',
      office_type_id: 'city-officer',
      unit_kind: 'city',
      unit_from: 'jurisdiction_name',
      strip_words: ['city'],
      district_from: 'none',
      title: 'City Attorney',
      match_title: true,
    });
    const officerRules = [clerkRule, treasurerRule, attorneyRule];

    const placedClerk = placeGroup(
      group({
        source: 'medsl',
        officeText: 'CITY CLERK',
        jurisdictionText: 'Fixtureville',
      }),
      officerRules,
      UNITS,
      'ZZ',
    );
    const placedTreasurer = placeGroup(
      group({
        source: 'medsl',
        officeText: 'CITY TREASURER',
        jurisdictionText: 'Fixtureville',
      }),
      officerRules,
      UNITS,
      'ZZ',
    );
    const placedAttorney = placeGroup(
      group({
        source: 'medsl',
        officeText: 'CITY ATTORNEY',
        jurisdictionText: 'Fixtureville',
      }),
      officerRules,
      UNITS,
      'ZZ',
    );

    expect(placedClerk).toMatchObject({
      key: 'ZZ|census:900010|city-officer|all|city-clerk',
      unitKey: 'census:900010',
    });
    expect(placedTreasurer).toMatchObject({
      key: 'ZZ|census:900010|city-officer|all|city-treasurer',
      unitKey: 'census:900010',
    });
    expect(placedAttorney).toMatchObject({
      key: 'ZZ|census:900010|city-officer|all|city-attorney',
      unitKey: 'census:900010',
    });

    // 4-part keys remain backward compatible; 5-part keys preserve their role segment.
    expect(parseInventoryKey(inventoryKey('ZZ', 'census:900010', 'city-council', null))).toEqual({
      state: 'ZZ',
      unitKey: 'census:900010',
      officeTypeId: 'city-council',
      label: 'all',
    });
    expect(
      parseInventoryKey(inventoryKey('ZZ', 'census:900010', 'city-officer', null, 'City Clerk')),
    ).toEqual({
      state: 'ZZ',
      unitKey: 'census:900010',
      officeTypeId: 'city-officer',
      label: 'all',
      role: 'city-clerk',
    });

    // Five-part keys resolve cleanly to their own city-officer slug without colliding.
    const officeRefs: readonly InventoryOfficeRef[] = [
      {
        slug: 'zz-fixtureville-city-clerk',
        identity: 'contest:ZZ|census:900010|city-officer|all|city-clerk',
        jurisdiction_key: 'census:900010',
        office_type_id: 'city-officer',
        title: 'Fixtureville city City Clerk',
        district_key: 'tiger:place:900010',
      },
      {
        slug: 'zz-fixtureville-city-treasurer',
        identity: 'contest:ZZ|census:900010|city-officer|all|city-treasurer',
        jurisdiction_key: 'census:900010',
        office_type_id: 'city-officer',
        title: 'Fixtureville city City Treasurer',
        district_key: 'tiger:place:900010',
      },
    ];
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-officer|all|city-clerk', officeRefs, {
        text: 'City Clerk',
        required: true,
      }),
    ).toBe('zz-fixtureville-city-clerk');
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-officer|all|city-treasurer', officeRefs, {
        text: 'City Treasurer',
        required: true,
      }),
    ).toBe('zz-fixtureville-city-treasurer');
  });
});

describe('cleanTitle', () => {
  it('strips term-length phrases, party affixes, vote instructions, and spelled-out numbers on a copy', () => {
    expect(cleanTitle('City of Dover - Mayor (2 Year Term)')).toEqual({
      title: 'City of Dover - Mayor',
      short: true,
    });
    expect(cleanTitle('City of Dover - Mayor (4 Year Term)')).toEqual({
      title: 'City of Dover - Mayor',
      short: false,
    });
    expect(cleanTitle('Marion Township Treasurer Partial Term Ending 12/31/2027')).toEqual({
      title: 'Marion Township Treasurer',
      short: true,
    });
    expect(cleanTitle('City of Dover Council - Unexpired Term (Vote for 1)')).toEqual({
      title: 'City of Dover Council',
      short: true,
    });
    expect(
      cleanTitle('City of Dover Council - To Fill Vacancy (Vote for not more than 3)'),
    ).toEqual({
      title: 'City of Dover Council',
      short: true,
    });
    expect(cleanTitle('DEM - Mayor - Dover')).toEqual({
      title: 'Mayor - Dover',
      short: false,
    });
    expect(cleanTitle('Mayor - Dover - Republican')).toEqual({
      title: 'Mayor - Dover',
      short: false,
    });
    expect(cleanTitle('Special Election for City of Dover Mayor')).toEqual({
      title: 'City of Dover Mayor',
      short: true,
    });
    expect(cleanTitle('COUNTY BOARD - MEMBER DISTRICT ONE')).toEqual({
      title: 'COUNTY BOARD - MEMBER DISTRICT 1',
      short: false,
    });
    expect(cleanTitle('City Council District Twenty-Six')).toEqual({
      title: 'City Council District 26',
      short: false,
    });
    expect(cleanTitle('City Council District Twenty Six')).toEqual({
      title: 'City Council District 26',
      short: false,
    });
    expect(cleanTitle('Board of Ed Mem UTE 12/31/27')).toEqual({
      title: 'Board of Ed Mem UTE 12/31/27',
      short: true,
    });
    expect(cleanTitle('Water &amp; Sewer District 1 Commissioner 2')).toEqual({
      title: 'Water & Sewer District 1 Commissioner 2',
      short: false,
    });
    expect(cleanTitle('City of Dover Mayor City of Dover Mayor')).toEqual({
      title: 'City of Dover Mayor',
      short: false,
    });
  });

  it('avoids false positives on place names like Ute, Demopolis, Republic, and Special District titles', () => {
    expect(cleanTitle('City of Ute - Mayor')).toEqual({
      title: 'City of Ute - Mayor',
      short: false,
    });
    expect(cleanTitle('City of Demopolis Mayor')).toEqual({
      title: 'City of Demopolis Mayor',
      short: false,
    });
    expect(cleanTitle('Town of Republic Mayor')).toEqual({
      title: 'Town of Republic Mayor',
      short: false,
    });
    expect(cleanTitle('Special District Commissioner Position 1')).toEqual({
      title: 'Special District Commissioner Position 1',
      short: false,
    });
  });

  it('preserves raw officeText on the contest group while placing cleaned titles and as-written unit names', () => {
    const rawGroup = group({
      officeText: 'CITY OF FIXTUREVILLE COUNCIL (2 Year Term)',
      districtText: null,
    });
    const placed = placeGroup(rawGroup, RULES, UNITS, 'ZZ');
    expect(placed).toMatchObject({ key: 'ZZ|census:900010|city-council|all' });
    expect(rawGroup.officeText).toBe('CITY OF FIXTUREVILLE COUNCIL (2 Year Term)');

    // As-written match preserves cities ending in "City" (e.g. Garden City).
    const gardenUnits = unitIndex(
      [jurisdiction('900050', 'city', 'Garden City city')],
      new Map([['900050', { fips_state: '99', fips_county: '001' }]]),
    );
    expect(
      placeGroup(
        group({ officeText: 'CITY OF GARDEN CITY COUNCIL', districtText: null }),
        RULES,
        gardenUnits,
        'ZZ',
      ),
    ).toMatchObject({ key: 'ZZ|census:900050|city-council|all' });
  });
});

describe('published local-contests.yaml rules for WA county sites, Otsego NY, AL, and multi-state feeds', () => {
  it('places Washington enhanced-voting county, charter county, utility, municipal, and district contests', async () => {
    const rules = await loadLocalContestRules();
    const waUnits = unitIndex(
      [
        { ...jurisdiction('530067', 'county', 'Thurston County'), state: 'WA' },
        { ...jurisdiction('530055', 'county', 'San Juan County'), state: 'WA' },
        { ...jurisdiction('530101', 'city', 'Tacoma city'), state: 'WA' },
        { ...jurisdiction('530102', 'school_district', 'Curlew School District'), state: 'WA' },
        {
          ...jurisdiction(
            '530103',
            'special_district',
            'Thurston County Public Utility District No. 1',
          ),
          state: 'WA',
        },
        {
          ...jurisdiction(
            '530104',
            'special_district',
            'Thurston County Fire Protection District 1',
          ),
          state: 'WA',
        },
      ],
      new Map([
        ['530067', { fips_state: '53', fips_county: '067' }],
        ['530055', { fips_state: '53', fips_county: '055' }],
        ['530101', { fips_state: '53', fips_county: '067' }],
        ['530102', { fips_state: '53', fips_county: '067' }],
        ['530103', { fips_state: '53', fips_county: '067' }],
        ['530104', { fips_state: '53', fips_county: '067' }],
      ]),
    );
    const placeWa = (
      officeText: string,
      countyFips = '53067',
      jurisdictionText = 'Thurston County',
    ) =>
      placeGroup(
        group({
          source: 'enhanced-voting',
          officeText,
          districtText: null,
          jurisdictionText,
          countyFips,
        }),
        rules,
        waUnits,
        'WA',
      );
    expect(placeWa('Thurston County Assessor')).toMatchObject({
      key: 'WA|census:530067|county-assessor|all',
    });
    expect(placeWa('Thurston County Prosecuting Attorney')).toMatchObject({
      key: 'WA|census:530067|district-attorney|all',
    });
    expect(placeWa('Thurston County Commissioner District 3')).toMatchObject({
      key: 'WA|census:530067|county-commission|3',
    });
    expect(
      placeWa('San Juan County Council Residency District 2', '53055', 'San Juan County'),
    ).toMatchObject({
      key: 'WA|census:530055|county-commission|2',
    });
    expect(placeWa('Public Utility District No. 1 Commissioner District 2')).toMatchObject({
      key: 'WA|census:530103|public-power-board|2',
    });
    expect(placeWa('CITY OF TACOMA Council at Large Pos. 7 (2 Year Unexpired Term)')).toMatchObject(
      {
        key: 'WA|census:530101|city-council|position-7',
      },
    );
    expect(placeWa('CURLEW SD 050 SCHOOL DIRECTOR #1')).toMatchObject({
      key: 'WA|census:530102|school-board|1',
    });
    expect(placeWa('FIRE DISTRICT 1 COMMISSIONER 1')).toMatchObject({
      key: 'WA|census:530104|fire-district-board|1',
    });
  });

  it('places Otsego County NY representative, town, and village contests under ny-otsego-results', async () => {
    const rules = await loadLocalContestRules();
    const nyUnits = unitIndex(
      [
        { ...jurisdiction('360077', 'county', 'Otsego County'), state: 'NY' },
        { ...jurisdiction('360201', 'township', 'Hartwick town'), state: 'NY' },
        { ...jurisdiction('360202', 'city', 'Cooperstown village'), state: 'NY' },
      ],
      new Map([
        ['360077', { fips_state: '36', fips_county: '077' }],
        ['360201', { fips_state: '36', fips_county: '077' }],
        ['360202', { fips_state: '36', fips_county: '077' }],
      ]),
    );
    const placeOtsego = (officeText: string) =>
      placeGroup(
        group({
          source: 'ny-otsego-results',
          officeText,
          districtText: null,
          jurisdictionText: 'Otsego County',
          countyFips: '36077',
        }),
        rules,
        nyUnits,
        'NY',
      );
    expect(placeOtsego('County Representative District 1 (Vote for 1)')).toMatchObject({
      key: 'NY|census:360077|county-commission|1',
    });
    expect(placeOtsego('County Legislator 4th District')).toMatchObject({
      key: 'NY|census:360077|county-commission|4',
    });
    expect(placeOtsego('Hartwick Town Councilperson')).toMatchObject({
      key: 'NY|census:360201|city-council|all',
    });
    expect(placeOtsego('Supervisor Hartwick')).toMatchObject({
      key: 'NY|census:360201|township-board|all',
    });
    expect(placeOtsego('Village Mayor Village of Cooperstown')).toMatchObject({
      key: 'NY|census:360202|mayor|all',
    });
  });

  it('places Alabama county commission and county board of education title variants', async () => {
    const rules = await loadLocalContestRules();
    const alUnits = unitIndex(
      [
        { ...jurisdiction('010077', 'county', 'Lauderdale County'), state: 'AL' },
        { ...jurisdiction('010021', 'county', 'Chilton County'), state: 'AL' },
        { ...jurisdiction('010043', 'county', 'Cullman County'), state: 'AL' },
        {
          ...jurisdiction('010143', 'school_district', 'Cullman County School District'),
          state: 'AL',
        },
        {
          ...jurisdiction('010121', 'school_district', 'Chilton County School District'),
          state: 'AL',
        },
        {
          ...jurisdiction('010101', 'school_district', 'Autauga County School District'),
          state: 'AL',
        },
      ],
      new Map([
        ['010077', { fips_state: '01', fips_county: '077' }],
        ['010021', { fips_state: '01', fips_county: '021' }],
        ['010043', { fips_state: '01', fips_county: '043' }],
        ['010143', { fips_state: '01', fips_county: '043' }],
        ['010121', { fips_state: '01', fips_county: '021' }],
        ['010101', { fips_state: '01', fips_county: '001' }],
      ]),
    );
    const placeAl = (officeText: string, jurisdictionText: string, countyFips: string) =>
      placeGroup(
        group({
          source: 'al-sos-results',
          officeText,
          districtText: null,
          jurisdictionText,
          countyFips,
        }),
        rules,
        alUnits,
        'AL',
      );
    // Lauderdale compound district + place label.
    expect(
      placeAl('LAUDERDALE COUNTY COMMISSION, DIST NO. 1 PL NO. 2', 'Lauderdale', '01077'),
    ).toMatchObject({
      key: 'AL|census:010077|county-commission|district-1-place-2',
      label: 'DISTRICT 1 PLACE 2',
    });
    // CO without dot, single-S COMMISION, ASSOC COMMISSIONER, loose trailing SION.
    expect(placeAl('CULLMAN CO COMMISION, DIST 2 SION', 'Cullman', '01043')).toMatchObject({
      key: 'AL|census:010043|county-commission|2',
    });
    expect(placeAl('ASSOC COMMISSIONER DIST 3', 'Lauderdale', '01077')).toMatchObject({
      key: 'AL|census:010077|county-commission|3',
    });
    // Chairman / Chair / President of the commission.
    expect(placeAl('CHAIRMAN, CULLMAN COUNTY COMMISSION', 'Cullman', '01043')).toMatchObject({
      key: 'AL|census:010043|county-commission|all',
    });
    expect(placeAl('COUNTY COMMISSION PRESIDENT', 'Cullman', '01043')).toMatchObject({
      key: 'AL|census:010043|county-commission|all',
    });
    // CO without dot + BD OF ED + school name before DIST + AT-LARGE + whole-board Chilton.
    expect(placeAl('AUTAUGA CO BD OF ED, DIST 4', 'Autauga', '01001')).toMatchObject({
      key: 'AL|census:010101|school-board|4',
    });
    expect(placeAl('CULLMAN CO BOARD OF ED, FAIRVIEW DIST 2', 'Cullman', '01043')).toMatchObject({
      key: 'AL|census:010143|school-board|2',
    });
    expect(placeAl('CULLMAN COUNTY BOARD OF EDUCATION AT-LARGE', 'Cullman', '01043')).toMatchObject(
      {
        key: 'AL|census:010143|school-board|all',
      },
    );
    expect(placeAl('CHILTON COUNTY COMMISSION', 'Chilton', '01021')).toMatchObject({
      key: 'AL|census:010021|county-commission|all',
    });
    expect(placeAl('CHILTON COUNTY BOARD OF EDUCATION', 'Chilton', '01021')).toMatchObject({
      key: 'AL|census:010121|school-board|all',
    });
  });

  it('places multi-state sample contests using cleanTitle and abbreviation squeezing', async () => {
    const rules = await loadLocalContestRules();
    const sampleUnits = unitIndex(
      [
        { ...jurisdiction('190101', 'city', 'Oto city'), state: 'IA' },
        { ...jurisdiction('390101', 'city', 'Shaker Heights city'), state: 'OH' },
        { ...jurisdiction('170101', 'county', 'Sangamon County'), state: 'IL' },
        { ...jurisdiction('480101', 'city', 'Keller city'), state: 'TX' },
      ],
      new Map([
        ['190101', { fips_state: '19', fips_county: '193' }],
        ['390101', { fips_state: '39', fips_county: '035' }],
        ['170101', { fips_state: '17', fips_county: '167' }],
        ['480101', { fips_state: '48', fips_county: '439' }],
      ]),
    );
    expect(
      placeGroup(
        group({
          source: 'ia-clarity-results',
          officeText: 'City of Oto - Mayor (2 Year Term)',
          districtText: null,
          jurisdictionText: 'Woodbury',
          countyFips: '19193',
        }),
        rules,
        sampleUnits,
        'IA',
      ),
    ).toMatchObject({ key: 'IA|census:190101|mayor|all' });
    expect(
      placeGroup(
        group({
          source: 'enhanced-voting',
          officeText: 'Shaker Hts Council',
          districtText: null,
          jurisdictionText: 'Cuyahoga County',
          countyFips: '39035',
        }),
        rules,
        sampleUnits,
        'OH',
      ),
    ).toMatchObject({ key: 'OH|census:390101|city-council|all' });
    expect(
      placeGroup(
        group({
          source: 'clarity-enr',
          officeText: 'COUNTY BOARD - MEMBER DISTRICT ONE',
          districtText: null,
          jurisdictionText: 'Sangamon County',
          countyFips: '17167',
        }),
        rules,
        sampleUnits,
        'IL',
      ),
    ).toMatchObject({ key: 'IL|census:170101|county-commission|district-1' });
    expect(
      placeGroup(
        group({
          source: 'clarity-enr',
          officeText: 'City of Keller City Council Place 5 (Unexpired Term)',
          districtText: null,
          jurisdictionText: 'Tarrant',
          countyFips: '48439',
        }),
        rules,
        sampleUnits,
        'TX',
      ),
    ).toMatchObject({ key: 'TX|census:480101|city-council|place-5' });
  });

  it('attaches labelled seat contests to the unit’s single whole-unit board and passes seatLabel through', () => {
    const board = office({
      slug: 'zz-fixtureville-council',
      title: 'Fixtureville City Council',
      seats: 7,
    });
    const unknownSizeBoard = office({
      slug: 'zz-fixtureville-council-unknown',
      title: 'Fixtureville City Council',
      seat_count_known: false,
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|seat-3', [board])).toBe(
      'zz-fixtureville-council',
    );
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|seat-3', [unknownSizeBoard])).toBe(
      'zz-fixtureville-council-unknown',
    );
    // Labelled contest returns seatLabel when falling back to a single whole-unit board.
    expect(
      resolveInventoryContest(group({ districtText: 'WARD 4' }), {
        rules: RULES,
        units: UNITS,
        offices: [board],
        state: 'ZZ',
      }),
    ).toEqual({
      officeSlug: 'zz-fixtureville-council',
      key: 'ZZ|census:900010|city-council|ward-4',
      seatLabel: 'ward-4',
    });
    // At-large contest in a ward city stays attached to the board with seatLabel 'at-large'.
    expect(
      resolveInventoryContest(group({ districtText: 'AT-LARGE' }), {
        rules: RULES,
        units: UNITS,
        offices: [board],
        state: 'ZZ',
      }),
    ).toEqual({
      officeSlug: 'zz-fixtureville-council',
      key: 'ZZ|census:900010|city-council|all',
      seatLabel: 'at-large',
    });
    // Never falls back onto a single-seat office, two competing boards, or a unit that already has per-seat offices.
    const singleSeat = office({ slug: 'zz-fixtureville-single', seats: 1 });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|seat-3', [singleSeat])).toBeNull();
    expect(
      inventoryOfficeSlug('ZZ|census:900010|city-council|seat-3', [
        board,
        office({
          slug: 'zz-fixtureville-council-b',
          identity: 'census:900010|council-b|x',
          seats: 3,
        }),
      ]),
    ).toBeNull();
    const ward1 = office({
      slug: 'zz-fixtureville-council-ward-1',
      district_key: 'parent_fallback:census:900010:ward-1',
      seats: 1,
    });
    expect(inventoryOfficeSlug('ZZ|census:900010|city-council|ward-9', [ward1, board])).toBeNull();
    // Yet an at-large contest in a city with per-ward offices still attaches to the at-large board.
    expect(
      resolveInventoryContest(group({ districtText: 'AT-LARGE' }), {
        rules: RULES,
        units: UNITS,
        offices: [ward1, board],
        state: 'ZZ',
      }),
    ).toEqual({
      officeSlug: 'zz-fixtureville-council',
      key: 'ZZ|census:900010|city-council|all',
      seatLabel: 'at-large',
    });
  });

  it('places Spotsylvania County, Virginia November 2023 district contests onto the county board with distinct seat labels', async () => {
    const rules = await loadLocalContestRules();
    const vaUnits = unitIndex(
      [
        { ...jurisdiction('114530', 'county', 'Spotsylvania County'), state: 'VA' },
        { ...jurisdiction('114531', 'county', 'Essex County'), state: 'VA' },
      ],
      new Map([
        ['114530', { fips_state: '51', fips_county: '177' }],
        ['114531', { fips_state: '51', fips_county: '057' }],
      ]),
    );
    const vaOffices: readonly InventoryOfficeRef[] = [
      {
        slug: 'va-spotsylvania-county-board-of-supervisors',
        identity: 'census:114530|board-of-supervisors|tiger:county:51177',
        jurisdiction_key: 'census:114530',
        office_type_id: 'county-commission',
        district_key: 'tiger:county:51177',
        title: 'Spotsylvania County Board of Supervisors',
        seats: 7,
      },
      {
        slug: 'va-essex-county-board-of-supervisors',
        identity: 'census:114531|board-of-supervisors|tiger:county:51057',
        jurisdiction_key: 'census:114531',
        office_type_id: 'county-commission',
        district_key: 'tiger:county:51057',
        title: 'Essex County Board of Supervisors',
        seats: 5,
      },
    ];
    for (const [districtText, expectedSeat] of [
      ['Chancellor', 'chancellor'],
      ['Courtland', 'courtland'],
      ['Livingston', 'livingston'],
      ['Salem', 'salem'],
    ] as const) {
      expect(
        resolveInventoryContest(
          group({
            source: 'va-results',
            electionDate: '2023-11-07',
            officeText: 'Board of Supervisors',
            districtText,
            jurisdictionText: 'Spotsylvania County',
            countyFips: null,
          }),
          { state: 'VA', rules, units: vaUnits, offices: vaOffices },
        ),
        districtText,
      ).toEqual({
        officeSlug: 'va-spotsylvania-county-board-of-supervisors',
        key: 'VA|census:114530|county-commission|all',
        seatLabel: expectedSeat,
      });
    }
    // A whole-county contest whose districtText repeats the county name carries no sub-district label.
    expect(
      resolveInventoryContest(
        group({
          source: 'va-results',
          electionDate: '2023-11-07',
          officeText: 'Board of Supervisors',
          districtText: 'Essex County',
          jurisdictionText: 'Essex County',
          countyFips: null,
        }),
        { state: 'VA', rules, units: vaUnits, offices: vaOffices },
      ),
    ).toEqual({
      officeSlug: 'va-essex-county-board-of-supervisors',
      key: 'VA|census:114531|county-commission|all',
    });
  });

  it('derives 5-digit county FIPS from tiger:cousub keys in unitIndex for Iowa townships absent from the Census listing without altering listed units', () => {
    const iaPolkCounty: BJurisdiction = {
      ...jurisdiction('164262', 'county', 'Polk County'),
      state: 'IA',
    };
    const iaTownship: BJurisdiction = {
      source_key: 'tiger:cousub:1915390846',
      kind: 'township',
      name: 'Crocker township',
      state: 'IA',
      census_id: null,
      parent_key: 'census:164262',
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const iaPeerTownshipOtherCounty: BJurisdiction = {
      ...iaTownship,
      source_key: 'tiger:cousub:1904990846',
      name: 'Crocker township',
      parent_key: 'census:164200',
    };
    const listedCity: BJurisdiction = {
      ...jurisdiction('164300', 'city', 'Ankeny city'),
      state: 'IA',
    };

    const indexed = unitIndex(
      [iaPolkCounty, iaTownship, iaPeerTownshipOtherCounty, listedCity],
      new Map([
        ['164262', { fips_state: '19', fips_county: '153' }],
        ['164300', { fips_state: '19', fips_county: '153' }],
      ]),
    );
    expect(indexed.find((u) => u.key === 'tiger:cousub:1915390846')?.countyGeoids).toEqual([
      '19153',
    ]);
    expect(indexed.find((u) => u.key === 'tiger:cousub:1904990846')?.countyGeoids).toEqual([
      '19049',
    ]);
    expect(indexed.find((u) => u.key === 'census:164300')?.countyGeoids).toEqual(['19153']);

    // Same-named townships in different counties disambiguate cleanly by county FIPS.
    const iaTwpRule = rule({
      state: 'IA',
      source: 'clarity-enr',
      office_pattern: '^(?<unit>.+?) TOWNSHIP TRUSTEE$',
      office_type_id: 'township-board',
      unit_kind: 'township',
      unit_from: 'unit',
      strip_words: ['township'],
      title: 'Township Trustee',
    });
    const placed = placeGroup(
      group({
        source: 'clarity-enr',
        electionDate: '2026-11-03',
        officeText: 'CROCKER TOWNSHIP TRUSTEE',
        jurisdictionText: 'Polk County',
        countyFips: '19153',
      }),
      [iaTwpRule],
      indexed,
      'IA',
    );
    expect(placed).toMatchObject({
      key: 'IA|tiger:cousub:1915390846|township-board|all',
    });
  });
});
