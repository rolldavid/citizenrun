import { describe, expect, it } from 'vitest';
import { assignOfficeSlugs, assignSlugs } from '../../lib/slug.ts';
import type { InventoryRow } from '../contests/inventory.ts';
import { verifiedBoardSizesForState } from './board-sizes.ts';
import { inventoryOffices } from './inventory-offices.ts';
import type { InventoryOfficesInput, InventoryUnitOffice } from './inventory-offices.ts';
import type { ExpandUnit } from './units.ts';

const CHECKED = '2026-12-05T12:00:00.000Z';
const OLD_URL = 'https://example.test/zz/results-2022.csv';
const NEW_URL = 'https://example.test/zz/results-2024.csv';

function unit(
  key: string,
  kind: ExpandUnit['kind'],
  name: string,
  extra: Partial<ExpandUnit> = {},
): ExpandUnit {
  return {
    key,
    kind,
    name,
    population: 1000,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName: null,
    schoolLevel: null,
    countyGeoid: '99001',
    placeGeoid: null,
    ownDistrictKey: `county_approx:${key}`,
    exactViaKeys: ['tiger:county:99001'],
    ...extra,
  };
}

const CITY = unit('census:990002', 'city', 'Fixture City', {
  placeGeoid: '9900100',
  ownDistrictKey: 'tiger:place:9900100',
  exactViaKeys: ['tiger:place:9900100'],
});
const SCHOOL = unit('census:990010', 'school_district', 'Fixture School District');

function row(
  unitKey: string,
  officeTypeId: string,
  label: string | null,
  title: string,
  extra: Partial<InventoryRow> = {},
): InventoryRow {
  const labelKey = label === null ? 'all' : label.toLowerCase().replaceAll(' ', '-');
  return {
    key: `ZZ|${unitKey}|${officeTypeId}|${labelKey}`,
    state: 'ZZ',
    jurisdiction_key: unitKey,
    office_type_id: officeTypeId,
    label,
    title,
    body_text: title.toUpperCase(),
    magnitudes: [1],
    special_only: false,
    contests: [
      {
        source: 'medsl',
        election_date: '2024-11-05',
        kind: 'general',
        office_text: title.toUpperCase(),
        district_text: label,
        source_url: NEW_URL,
      },
      {
        source: 'medsl',
        election_date: '2022-11-08',
        kind: 'general',
        office_text: title.toUpperCase(),
        district_text: label,
        source_url: OLD_URL,
      },
    ],
    first_seen: '2022-11-08',
    last_seen: '2024-11-05',
    ...extra,
  };
}

function office(
  slug: string,
  officeTypeId: string,
  kind: 'template' | 'placeholder' | 'entry',
): InventoryUnitOffice {
  return {
    officeTypeId,
    placeholder: kind !== 'template',
    fromPlaceholderEntry: kind === 'entry',
    slug,
  };
}

function plan(overrides: Partial<InventoryOfficesInput>) {
  return inventoryOffices({
    state: 'ZZ',
    rows: [],
    units: new Map([CITY, SCHOOL].map((u) => [u.key, u])),
    unitOffices: new Map(),
    checkedAt: CHECKED,
    wards: new Set(),
    assignSlugs: (requests) => assignSlugs(new Map(), requests).assigned,
    ...overrides,
  });
}

const COUNCIL = (label: string) =>
  row(CITY.key, 'city-council', label, `Fixture City City Council, ${label}`);
const MAYOR = row(CITY.key, 'mayor', null, 'Fixture City Mayor');

describe('inventoryOffices', () => {
  it('a placeholder unit gets its inventory offices instead', () => {
    const out = plan({
      rows: [COUNCIL('Ward 1'), COUNCIL('Ward 2'), COUNCIL('Ward 3'), MAYOR],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
    });
    expect(out.replacedPlaceholders).toEqual(['zz-fixture-city']);
    expect(out.offices.map((o) => [o.slug, o.office_type_id, o.placeholder, o.seats])).toEqual([
      ['zz-fixture-city-city-council-ward-1', 'city-council', false, 1],
      ['zz-fixture-city-city-council-ward-2', 'city-council', false, 1],
      ['zz-fixture-city-city-council-ward-3', 'city-council', false, 1],
      ['zz-fixture-city-mayor', 'mayor', false, 1],
    ]);
    expect(out.refs.map((r) => r.identity)).toEqual([
      'contest:ZZ|census:990002|city-council|ward-1',
      'contest:ZZ|census:990002|city-council|ward-2',
      'contest:ZZ|census:990002|city-council|ward-3',
      'contest:ZZ|census:990002|mayor|all',
    ]);
    for (const ref of out.refs) {
      expect(ref).toMatchObject({
        schedule: null,
        track_set: null,
        template_key: null,
        seats: 1,
        body_size: null,
        term_years: null,
        partisan: null,
        origin: 's04-expand',
      });
    }
    for (const o of out.offices) {
      expect(o).toMatchObject({
        body_size: null,
        seats_up_next: null,
        term_years: null,
        term_limit_terms: null,
        partisan: null,
        pay_annual_cents: null,
        eligibility: null,
      });
      expect(Object.keys(o.field_meta)).toEqual(['title']);
    }
    expect(out.offices.find((o) => o.office_type_id === 'mayor')?.district_key).toBe(
      'tiger:place:9900100',
    );
    expect(out.unassigned).toEqual([]);
  });

  it('a placeholder entry office is replaced by numbered seats and inherits template metadata', () => {
    const seats = [1, 2, 3, 4, 5].map((n) =>
      row(
        SCHOOL.key,
        'school-board',
        `District ${String(n)}`,
        `Fixture School District Board of Education, District ${String(n)}`,
      ),
    );
    const termStart = { month: 1, day: 1, nth_weekday: null, year_offset: 1 } as const;
    const eligibility = [
      {
        kind: 'residency' as const,
        value: 'Resident of the school district',
        quote: 'Each member shall reside in the school district.',
        source_url: 'https://example.test/zz/code/12-3',
        confidence: 'high' as const,
      },
    ];
    const out = plan({
      rows: seats,
      unitOffices: new Map([
        [
          SCHOOL.key,
          [
            {
              ...office('zz-fixture-school-district-school-board', 'school-board', 'entry'),
              templateKey: 'school-board',
              termYears: 4,
              termLimitTerms: 2,
              termStart,
              partisan: false,
              schedule: 'zz_school_november',
              trackSet: 'zz_school_nonpartisan',
              legalSizes: [5, 7],
              eligibility,
              fieldMeta: {
                term_limit_terms: {
                  source_url: 'https://example.test/zz/code/12-4',
                  quote: 'No member shall serve more than two consecutive terms.',
                  confidence: 'high' as const,
                  checked_at: CHECKED,
                },
              },
            },
          ],
        ],
      ]),
    });
    expect(out.replacedPlaceholders).toEqual(['zz-fixture-school-district-school-board']);
    expect(out.offices).toHaveLength(5);
    expect(out.offices[0]).toMatchObject({
      slug: 'zz-fixture-school-district-board-of-education-district-1',
      district_key: 'parent_fallback:census:990010:district-1',
      term_years: 4,
      term_limit_terms: 2,
      partisan: false,
      seats: 1,
      body_size: 5,
      eligibility,
    });
    expect(out.offices[0]?.field_meta['term_limit_terms']).toEqual({
      source_url: 'https://example.test/zz/code/12-4',
      quote: 'No member shall serve more than two consecutive terms.',
      confidence: 'high',
      checked_at: CHECKED,
    });
    expect(out.refs[0]).toMatchObject({
      template_key: 'school-board',
      term_years: 4,
      term_start: termStart,
      partisan: false,
      seats: 1,
      body_size: 5,
      schedule: 'zz_school_november',
      track_set: 'zz_school_nonpartisan',
    });
  });

  it('keeps the template office when the only ballot row names the whole body', () => {
    const wholeBoard = row(
      SCHOOL.key,
      'school-board',
      null,
      'Fixture School District Board of Education',
    );
    const outPlaceholderEntry = plan({
      rows: [wholeBoard],
      unitOffices: new Map([
        [SCHOOL.key, [office('zz-fixture-school-district-school-board', 'school-board', 'entry')]],
      ]),
    });
    expect(outPlaceholderEntry.replacedPlaceholders).toEqual([]);
    expect(outPlaceholderEntry.offices).toEqual([]);

    const outUnsizedTemplate = plan({
      rows: [wholeBoard],
      unitOffices: new Map([
        [
          SCHOOL.key,
          [
            {
              ...office('zz-fixture-school-district-school-board', 'school-board', 'template'),
              seatCountKnown: false,
            },
          ],
        ],
      ]),
    });
    expect(outUnsizedTemplate.replacedPlaceholders).toEqual([]);
    expect(outUnsizedTemplate.offices).toEqual([]);
  });

  it('marks ballot-created whole-body boards as unsized so verified board sizes apply', () => {
    const wholeBoard = row(
      SCHOOL.key,
      'school-board',
      null,
      'Fixture School District Board of Education',
    );
    const out = plan({
      rows: [wholeBoard],
      unitOffices: new Map(),
    });
    expect(out.offices).toHaveLength(1);
    expect(out.offices[0]).toMatchObject({
      office_type_id: 'school-board',
      placeholder: false,
      seats: 1,
      body_size: null,
      seats_known: false,
      seat_count_known: false,
    });
    expect(out.refs[0]?.seat_count_known).toBe(false);

    // Single-seat executive offices like mayor stay sized at 1 without seats_known: false.
    const mayorOut = plan({ rows: [MAYOR], unitOffices: new Map() });
    expect(mayorOut.offices[0]?.seats).toBe(1);
    expect(mayorOut.offices[0]?.seats_known).toBeUndefined();
    expect(mayorOut.offices[0]?.seat_count_known).toBeUndefined();
  });

  it('a placeholder entry office stays when the inventory has no row of its type', () => {
    const out = plan({
      rows: [
        row(SCHOOL.key, 'school-superintendent', null, 'Fixture School District Superintendent'),
      ],
      unitOffices: new Map([
        [SCHOOL.key, [office('zz-fixture-school-district-school-board', 'school-board', 'entry')]],
      ]),
    });
    expect(out.replacedPlaceholders).toEqual([]);
    expect(out.offices.map((o) => o.office_type_id)).toEqual(['school-superintendent']);
  });

  it('a missing type is added beside the template offices', () => {
    const out = plan({
      rows: [MAYOR],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city-city-council-district-1', 'city-council', 'template')]],
      ]),
    });
    expect(out.replacedPlaceholders).toEqual([]);
    expect(out.offices.map((o) => o.slug)).toEqual(['zz-fixture-city-mayor']);
  });

  it('a type the template already gives is not doubled', () => {
    const out = plan({
      rows: [COUNCIL('Ward 1'), COUNCIL('Ward 2')],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city-city-council-district-1', 'city-council', 'template')]],
      ]),
    });
    expect(out.offices).toEqual([]);
    expect(out.refs).toEqual([]);
    expect(out.fallbackPlans).toEqual([]);
    expect(out.replacedPlaceholders).toEqual([]);
  });

  it('special-only rows make nothing', () => {
    const out = plan({
      rows: [{ ...MAYOR, special_only: true }],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
    });
    expect(out.offices).toEqual([]);
    // The placeholder stays: no office replaces it.
    expect(out.replacedPlaceholders).toEqual([]);
  });

  it('ward seats stand in through parent_fallback unless a ward is loaded', () => {
    const out = plan({
      rows: [COUNCIL('Ward 1'), COUNCIL('Ward 2')],
      wards: new Set(['ward:9900100:ward-2']),
    });
    expect(out.offices.map((o) => o.district_key)).toEqual([
      'parent_fallback:census:990002:ward-1',
      'ward:9900100:ward-2',
    ]);
    expect(out.fallbackPlans).toEqual([
      {
        key: 'parent_fallback:census:990002:ward-1',
        jurisdictionKey: CITY.key,
        name: 'Fixture City Ward 1',
        ownDistrictKey: 'tiger:place:9900100',
        viaKeys: ['tiger:place:9900100'],
      },
    ]);
  });

  it('the title proof cites the newest contest', () => {
    const out = plan({ rows: [MAYOR] });
    expect(out.offices[0]?.field_meta['title']).toEqual({
      source_url: NEW_URL,
      quote: null,
      confidence: 'low',
      checked_at: CHECKED,
    });
  });

  it('a row of a unit stage 4 has no district for is counted, never made', () => {
    const out = plan({ rows: [row('census:990099', 'mayor', null, 'Fixture Lost City Mayor')] });
    expect(out.offices).toEqual([]);
    expect(out.unitMissing).toBe(1);
  });

  it('an identity the assigner leaves out is reported for slug_unique', () => {
    const out = plan({ rows: [MAYOR], assignSlugs: () => new Map() });
    expect(out.offices).toEqual([]);
    expect(out.unassigned).toEqual(['contest:ZZ|census:990002|mayor|all']);
  });

  it('passes retired placeholder identity and land metadata so 1-to-1 replacement keeps its registered slug', () => {
    const placeholderIdentity = `${SCHOOL.key}|placeholder|${SCHOOL.ownDistrictKey}`;
    const registry = new Map([[placeholderIdentity, 'zz-fixture-school-district']]);
    const out = plan({
      rows: [row(SCHOOL.key, 'school-board', null, 'Fixture School District Board of Education')],
      unitOffices: new Map([
        [
          SCHOOL.key,
          [
            {
              officeTypeId: 'school-board',
              placeholder: true,
              fromPlaceholderEntry: false,
              slug: 'zz-fixture-school-district',
              identity: placeholderIdentity,
            },
          ],
        ],
      ]),
      assignSlugs: (requests, options) =>
        assignOfficeSlugs(
          registry,
          requests,
          options?.retiredIdentities !== undefined
            ? { retiredIdentities: options.retiredIdentities }
            : undefined,
        ).assigned,
    });
    expect(out.replacedPlaceholders).toEqual(['zz-fixture-school-district']);
    expect(out.offices.map((o) => o.slug)).toEqual(['zz-fixture-school-district']);
  });

  it('preserves a step-3 city-council placeholder when the inventory only has a mayor contest', () => {
    const out = plan({
      rows: [MAYOR],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
    });
    expect(out.replacedPlaceholders).toEqual([]);
    expect(out.offices.map((o) => [o.slug, o.office_type_id, o.seats])).toEqual([
      ['zz-fixture-city-mayor', 'mayor', 1],
    ]);
  });

  it('sizes an at-large row beside numbered ward seats from the remaining verified board size without wiping ward offices', () => {
    const atLargeCouncil = row(CITY.key, 'city-council', null, 'Fixture City City Council');
    const verifiedBoardSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/charter', quote: 'Eight council members.' }],
        sizes: [
          {
            state: 'ZZ',
            unit_key: CITY.key,
            office_type_id: 'city-council',
            seats: 8,
            basis: 'official_source',
            source: 0,
            arrangement: 'mixed',
            grade: 'A',
          },
        ],
        removals: [],
      },
      'ZZ',
    );
    const out = plan({
      rows: [
        COUNCIL('District 1'),
        COUNCIL('District 2'),
        COUNCIL('District 3'),
        COUNCIL('District 4'),
        COUNCIL('District 5'),
        atLargeCouncil,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes,
    });
    expect(out.replacedPlaceholders).toEqual(['zz-fixture-city']);
    expect(out.offices).toHaveLength(6);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size, o.seats_known])).toEqual([
      ['zz-fixture-city-city-council', 3, 8, undefined],
      ['zz-fixture-city-city-council-district-1', 1, 8, undefined],
      ['zz-fixture-city-city-council-district-2', 1, 8, undefined],
      ['zz-fixture-city-city-council-district-3', 1, 8, undefined],
      ['zz-fixture-city-city-council-district-4', 1, 8, undefined],
      ['zz-fixture-city-city-council-district-5', 1, 8, undefined],
    ]);
    expect(out.offices[0]?.field_meta['seats']).toEqual({
      source_url: 'https://example.gov/charter',
      quote: 'Eight council members.',
      confidence: 'medium',
      checked_at: CHECKED,
    });
    expect(out.refs.find((r) => r.slug === 'zz-fixture-city-city-council')).toMatchObject({
      seats: 3,
      body_size: 8,
    });
  });

  it('respects mayor_in_number when computing remaining at-large seats beside numbered wards', () => {
    const atLargeCouncil = row(CITY.key, 'city-council', null, 'Fixture City City Council');
    const verifiedBoardSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/charter' }],
        sizes: [
          {
            state: 'ZZ',
            unit_key: CITY.key,
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            arrangement: 'mixed',
            grade: 'A',
            mayor_in_number: true,
          },
        ],
        removals: [],
      },
      'ZZ',
    );
    const out = plan({
      rows: [
        COUNCIL('Ward 1'),
        COUNCIL('Ward 2'),
        COUNCIL('Ward 3'),
        COUNCIL('Ward 4'),
        atLargeCouncil,
        MAYOR,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes,
    });
    // Effective council size is 7 - 1 = 6; 4 ward seats + 2 at-large seats = 6.
    const atLarge = out.offices.find((o) => o.slug === 'zz-fixture-city-city-council');
    expect(atLarge?.seats).toBe(2);
    expect(atLarge?.body_size).toBe(6);
    const wards = out.offices.filter((o) => o.slug.includes('ward-'));
    expect(wards).toHaveLength(4);
    for (const ward of wards) {
      expect(ward.seats).toBe(1);
      expect(ward.body_size).toBe(6);
    }
  });
});
