import { describe, expect, it } from 'vitest';
import { assignOfficeSlugs, assignSlugs } from '../../lib/slug.ts';
import type { InventoryRow } from '../contests/inventory.ts';
import { verifiedBoardSizesForState } from './board-sizes.ts';
import { inventoryOffices, officerTitleClass, resolveStateNamedArea } from './inventory-offices.ts';
import { targetWardUnitGeoid } from './offices.ts';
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

  it('sizes labelled and at-large seats from per-label ballot sums when they equal the verified board size', () => {
    const timedRow = (
      label: string | null,
      title: string,
      elections: readonly { date: string; magnitude: number }[],
    ) =>
      row(CITY.key, 'city-council', label, title, {
        magnitudes: [...new Set(elections.map((e) => e.magnitude))].sort((a, b) => a - b),
        contests: elections.map((e) => ({
          source: 'nc-enrs',
          election_date: e.date,
          kind: 'general' as const,
          office_text: title.toUpperCase(),
          district_text: label,
          source_url: NEW_URL,
          magnitude: e.magnitude,
        })),
      });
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
        timedRow('District 1', 'Fixture City City Council, District 1', [
          { date: '2025-11-04', magnitude: 1 },
        ]),
        timedRow('District 2', 'Fixture City City Council, District 2', [
          { date: '2025-11-04', magnitude: 1 },
        ]),
        timedRow('District 3', 'Fixture City City Council, District 3', [
          { date: '2023-11-07', magnitude: 1 },
        ]),
        timedRow('District 4', 'Fixture City City Council, District 4', [
          { date: '2023-11-07', magnitude: 1 },
        ]),
        timedRow('District 5', 'Fixture City City Council, District 5', [
          { date: '2023-11-07', magnitude: 1 },
        ]),
        timedRow(null, 'Fixture City City Council', [
          { date: '2025-11-04', magnitude: 2 },
          { date: '2023-11-07', magnitude: 1 },
          // Prior 4-year cycle (2021) must not be double-counted alongside 2025.
          { date: '2021-11-02', magnitude: 2 },
        ]),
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

  it('sizes Reidsville-style multi-seat districts and at-large seats from ballots (2 at-large, not 4)', () => {
    const ballotRow = (
      label: string | null,
      title: string,
      elections: readonly { date: string; magnitude: number }[],
    ) =>
      row(CITY.key, 'city-council', label, title, {
        magnitudes: [...new Set(elections.map((e) => e.magnitude))],
        contests: elections.map((e) => ({
          source: 'nc-enrs',
          election_date: e.date,
          kind: 'general' as const,
          office_text: title.toUpperCase(),
          district_text: label,
          source_url: NEW_URL,
          magnitude: e.magnitude,
        })),
      });
    const verifiedBoardSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://www.ncsbe.gov/results-data' }],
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
        ballotRow('District A', 'Fixture City City Council, District A', [
          { date: '2025-11-04', magnitude: 1 },
          { date: '2023-11-07', magnitude: 1 },
        ]),
        ballotRow('District B', 'Fixture City City Council, District B', [
          { date: '2025-11-04', magnitude: 1 },
          { date: '2023-11-07', magnitude: 1 },
        ]),
        ballotRow(null, 'Fixture City City Council', [
          { date: '2025-11-04', magnitude: 1 },
          { date: '2023-11-07', magnitude: 1 },
        ]),
        MAYOR,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes,
    });
    // Effective council size is 7 - 1 = 6: 2 in District A, 2 in District B, 2 at-large (never 6 - 2 = 4).
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(council.map((o) => [o.slug, o.seats, o.body_size, o.seats_known])).toEqual([
      ['zz-fixture-city-city-council', 2, 6, undefined],
      ['zz-fixture-city-city-council-district-a', 2, 6, undefined],
      ['zz-fixture-city-city-council-district-b', 2, 6, undefined],
    ]);
  });

  it('sizes Southport-style multi-seat wards (3 seats in each of 2 wards) from staggered 4-year ballots', () => {
    const ballotRow = (label: string, elections: readonly { date: string; magnitude: number }[]) =>
      row(CITY.key, 'city-council', label, `Fixture City City Council, ${label}`, {
        magnitudes: [...new Set(elections.map((e) => e.magnitude))],
        contests: elections.map((e) => ({
          source: 'nc-enrs',
          election_date: e.date,
          kind: 'general' as const,
          office_text: `CITY OF FIXTURE CITY COUNCIL ${label.toUpperCase()}`,
          district_text: label.toUpperCase(),
          source_url: NEW_URL,
          magnitude: e.magnitude,
        })),
      });
    const verifiedBoardSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://www.ncsbe.gov/results-data' }],
        sizes: [
          {
            state: 'ZZ',
            unit_key: CITY.key,
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            arrangement: 'district',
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
        ballotRow('Ward 1', [
          { date: '2025-11-04', magnitude: 2 },
          { date: '2023-11-07', magnitude: 1 },
          { date: '2021-11-02', magnitude: 2 },
        ]),
        ballotRow('Ward 2', [
          { date: '2025-11-04', magnitude: 1 },
          { date: '2023-11-07', magnitude: 2 },
          { date: '2021-11-02', magnitude: 1 },
        ]),
        MAYOR,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes,
    });
    const wards = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(wards.map((o) => [o.slug, o.seats, o.body_size, o.seats_known])).toEqual([
      ['zz-fixture-city-city-council-ward-1', 3, 6, undefined],
      ['zz-fixture-city-city-council-ward-2', 3, 6, undefined],
    ]);
  });

  it('treats October and November contests in the same year as one election (Laurinburg-style) and supports 2-year cycles', () => {
    const ballotRow = (
      label: string | null,
      title: string,
      elections: readonly { date: string; magnitude: number }[],
    ) =>
      row(CITY.key, 'city-council', label, title, {
        magnitudes: [...new Set(elections.map((e) => e.magnitude))],
        contests: elections.map((e) => ({
          source: 'nc-enrs',
          election_date: e.date,
          kind: 'general' as const,
          office_text: title.toUpperCase(),
          district_text: label,
          source_url: NEW_URL,
          magnitude: e.magnitude,
        })),
      });
    const laurinburgSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://www.ncsbe.gov/results-data' }],
        sizes: [
          {
            state: 'ZZ',
            unit_key: CITY.key,
            office_type_id: 'city-council',
            seats: 6,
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
    const laurinburg = plan({
      rows: [
        ballotRow('District 1', 'Fixture City City Council, District 1', [
          { date: '2025-11-04', magnitude: 1 },
          { date: '2023-11-07', magnitude: 1 },
        ]),
        ballotRow('District 2', 'Fixture City City Council, District 2', [
          { date: '2025-11-04', magnitude: 1 },
          { date: '2023-11-07', magnitude: 1 },
        ]),
        // Same-year October and November elections collapse to one 2023 figure (1 seat, not 2).
        ballotRow(null, 'Fixture City City Council', [
          { date: '2023-11-07', magnitude: 1 },
          { date: '2023-10-10', magnitude: 1 },
        ]),
        MAYOR,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes: laurinburgSizes,
    });
    const laurinburgCouncil = laurinburg.offices.filter((o) => o.office_type_id === 'city-council');
    expect(laurinburgCouncil.map((o) => [o.slug, o.seats, o.body_size, o.seats_known])).toEqual([
      ['zz-fixture-city-city-council', 1, 5, undefined],
      ['zz-fixture-city-city-council-district-1', 2, 5, undefined],
      ['zz-fixture-city-city-council-district-2', 2, 5, undefined],
    ]);

    // 2-year term council: 4-year window sums to 12 != 6, falls back to 2-year window summing to 6.
    const twoYearSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://www.ncsbe.gov/results-data' }],
        sizes: [
          {
            state: 'ZZ',
            unit_key: CITY.key,
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            arrangement: 'district',
            grade: 'A',
            mayor_in_number: true,
          },
        ],
        removals: [],
      },
      'ZZ',
    );
    const twoYear = plan({
      rows: [
        ballotRow('Ward 1', 'Fixture City City Council, Ward 1', [
          { date: '2025-11-04', magnitude: 2 },
          { date: '2023-11-07', magnitude: 2 },
        ]),
        ballotRow('Ward 2', 'Fixture City City Council, Ward 2', [
          { date: '2025-11-04', magnitude: 2 },
          { date: '2023-11-07', magnitude: 2 },
        ]),
        ballotRow('Ward 3', 'Fixture City City Council, Ward 3', [
          { date: '2025-11-04', magnitude: 2 },
          { date: '2023-11-07', magnitude: 2 },
        ]),
        MAYOR,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes: twoYearSizes,
    });
    expect(
      twoYear.offices
        .filter((o) => o.office_type_id === 'city-council')
        .map((o) => [o.slug, o.seats, o.body_size, o.seats_known]),
    ).toEqual([
      ['zz-fixture-city-city-council-ward-1', 2, 6, undefined],
      ['zz-fixture-city-city-council-ward-2', 2, 6, undefined],
      ['zz-fixture-city-city-council-ward-3', 2, 6, undefined],
    ]);
  });

  it('keeps body_size and leaves seats unknown when wards are missing (Georgia mixed city)', () => {
    const ballotRow = (label: string | null, title: string, magnitude: number) =>
      row(CITY.key, 'city-council', label, title, {
        magnitudes: [magnitude],
        contests: [
          {
            source: 'ga-sos',
            election_date: '2025-11-04',
            kind: 'general',
            office_text: title.toUpperCase(),
            district_text: label,
            source_url: NEW_URL,
            magnitude,
          },
        ],
      });
    // 5 council members + 1 separately elected mayor (verified seats: 6, mayor_in_number: true -> 5),
    // but only Ward 2 and At-Large appeared on the November 2025 ballot (sum = 2 != 5).
    const gaSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/ga-charter' }],
        sizes: [
          {
            state: 'ZZ',
            unit_key: CITY.key,
            office_type_id: 'city-council',
            seats: 6,
            basis: 'official_source',
            source: 0,
            arrangement: 'mixed',
            grade: 'B',
            mayor_in_number: true,
          },
        ],
        removals: [],
      },
      'ZZ',
    );
    const out = plan({
      rows: [
        ballotRow('Ward 2', 'Fixture City City Council, Ward 2', 1),
        ballotRow(null, 'Fixture City City Council', 1),
        MAYOR,
      ],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city', 'city-council', 'placeholder')]],
      ]),
      verifiedBoardSizes: gaSizes,
    });
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(
      council.map((o) => [o.slug, o.seats, o.body_size, o.seats_known, o.seat_count_known]),
    ).toEqual([
      ['zz-fixture-city-city-council', 1, 5, false, false],
      ['zz-fixture-city-city-council-ward-2', 1, 5, false, false],
    ]);
    for (const o of council) {
      expect(o.field_meta['body_size']).toBeDefined();
      expect(o.field_meta['seats']).toBeUndefined();
    }
    const councilRefs = out.refs.filter((r) => r.office_type_id === 'city-council');
    expect(councilRefs.map((r) => [r.slug, r.seats, r.body_size, r.seat_count_known])).toEqual([
      ['zz-fixture-city-city-council', 1, 5, false],
      ['zz-fixture-city-city-council-ward-2', 1, 5, false],
    ]);
  });

  it('compares role titles on mixed office types so a parish Coroner does not suppress Constable offices', () => {
    const parish = unit('census:220001', 'county', 'Acadia Parish', {
      countyGeoid: '22001',
      ownDistrictKey: 'tiger:county:22001',
      exactViaKeys: ['tiger:county:22001'],
    });
    const out = plan({
      state: 'LA',
      units: new Map([[parish.key, parish]]),
      rows: [
        row(parish.key, 'county-row-other', 'WARD 2', 'Acadia Parish Constable, Ward 2', {
          state: 'LA',
        }),
      ],
      unitOffices: new Map([
        [
          parish.key,
          [
            {
              officeTypeId: 'county-row-other',
              placeholder: false,
              fromPlaceholderEntry: false,
              slug: 'la-acadia-parish-coroner',
              title: 'Acadia Parish Coroner',
            },
          ],
        ],
      ]),
    });
    expect(out.offices).toHaveLength(1);
    expect(out.offices[0]?.title).toBe('Acadia Parish Constable, Ward 2');
  });

  it('never creates a duplicate mayor or drops a council placeholder when a modeled template mayor already exists', () => {
    const out = plan({
      rows: [MAYOR],
      unitOffices: new Map([
        [
          CITY.key,
          [
            office('zz-fixture-city-mayor', 'mayor', 'template'),
            office('zz-fixture-city', 'city-council', 'placeholder'),
          ],
        ],
      ]),
    });
    expect(out.offices).toEqual([]);
    expect(out.replacedPlaceholders).toEqual([]);
  });

  it('compares canonical officer title classes so Clerk and Treasurer both get offices without duplicating synonymous titles', () => {
    expect(officerTitleClass('Fixture Town Clerk', 'Fixture Town')).toBe('clerk');
    expect(officerTitleClass('Fixture City City Clerk', 'Fixture City')).toBe('clerk');
    expect(officerTitleClass('Fixture City Treasurer', 'Fixture City')).toBe('treasurer');
    expect(officerTitleClass('Fixture Town Tax Collector', 'Fixture Town')).toBe('collector');
    expect(officerTitleClass('Fixture Town Collector of Taxes', 'Fixture Town')).toBe('collector');
    expect(officerTitleClass('Fixture Town Receiver of Taxes', 'Fixture Town')).toBe('collector');
    expect(officerTitleClass('Fixture City Auditor', 'Fixture City')).toBe('auditor');
    expect(officerTitleClass('Fixture City City Attorney', 'Fixture City')).toBe('attorney');
    expect(officerTitleClass('Fixture Town Clerk-Treasurer', 'Fixture Town')).toBe('combined');

    const clerkRow = row(CITY.key, 'city-officer', null, 'Fixture City Clerk', {
      key: `ZZ|${CITY.key}|city-officer|all|clerk`,
    });
    const treasurerRow = row(CITY.key, 'city-officer', null, 'Fixture City Treasurer', {
      key: `ZZ|${CITY.key}|city-officer|all|treasurer`,
    });
    const collectorRow = row(CITY.key, 'city-officer', null, 'Fixture City Collector of Taxes', {
      key: `ZZ|${CITY.key}|city-officer|all|collector-of-taxes`,
    });
    const attorneyRow = row(CITY.key, 'city-officer', null, 'Fixture City City Attorney', {
      key: `ZZ|${CITY.key}|city-officer|all|city-attorney`,
    });

    const out = plan({
      rows: [clerkRow, treasurerRow, collectorRow, attorneyRow],
      unitOffices: new Map([
        [
          CITY.key,
          [
            {
              officeTypeId: 'city-officer',
              placeholder: false,
              fromPlaceholderEntry: false,
              slug: 'zz-fixture-city-town-clerk',
              title: 'Fixture City Town Clerk',
            },
            {
              officeTypeId: 'city-officer',
              placeholder: false,
              fromPlaceholderEntry: false,
              slug: 'zz-fixture-city-tax-collector',
              title: 'Fixture City Tax Collector',
            },
          ],
        ],
      ]),
    });

    expect(out.offices.map((o) => [o.title, o.office_type_id])).toEqual([
      ['Fixture City City Attorney', 'city-officer'],
      ['Fixture City Treasurer', 'city-officer'],
    ]);

    // A ballot with both Clerk and Treasurer in a city with no template officers creates both.
    const bothOut = plan({
      rows: [clerkRow, treasurerRow],
      unitOffices: new Map([
        [CITY.key, [office('zz-fixture-city-council', 'city-council', 'template')]],
      ]),
    });
    expect(bothOut.offices.map((o) => o.title)).toEqual([
      'Fixture City Clerk',
      'Fixture City Treasurer',
    ]);
  });

  it('keeps Kansas whole-unit multi-seat school boards and city councils intact when ballot inventory names numbered positions', () => {
    const usd512 = unit('census:213512', 'school_district', 'Shawnee Mission Public Schools', {
      countyGeoid: '20091',
      ownDistrictKey: 'tiger:unsd:2010512',
      exactViaKeys: ['tiger:unsd:2010512'],
    });
    const city1 = unit('census:164800', 'city', 'Sample City', {
      countyGeoid: '20121',
      ownDistrictKey: 'tiger:place:2099999',
      exactViaKeys: ['tiger:place:2099999'],
    });
    const makeKsRow = (
      unitKey: string,
      officeTypeId: 'school-board' | 'city-council',
      label: string | null,
      title: string,
      date: string,
      magnitude: number,
    ): InventoryRow => ({
      key: `KS|${unitKey}|${officeTypeId}|${label === null ? 'all' : label.toLowerCase().replaceAll(' ', '-')}`,
      state: 'KS',
      jurisdiction_key: unitKey,
      office_type_id: officeTypeId,
      label,
      title,
      body_text: title,
      magnitudes: [magnitude],
      special_only: false,
      contests: [
        {
          source: 'ks-local-results',
          election_date: date,
          kind: 'general',
          office_text: title,
          district_text: label,
          source_url: NEW_URL,
          magnitude,
        },
      ],
      first_seen: date,
      last_seen: date,
    });
    const positionRows = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      makeKsRow(
        usd512.key,
        'school-board',
        `POSITION ${String(n)}`,
        `Shawnee Mission Public Schools Board of Education, Position ${String(n)}`,
        n % 2 === 1 ? '2023-11-07' : '2025-11-04',
        1,
      ),
    );
    const wardRows = [1, 2, 3, 4].map((n) =>
      makeKsRow(
        city1.key,
        'city-council',
        `WARD ${String(n)}`,
        `Sample City Council, Ward ${String(n)}`,
        '2025-11-04',
        1,
      ),
    );
    const out = plan({
      state: 'KS',
      units: new Map([
        [usd512.key, usd512],
        [city1.key, city1],
      ]),
      rows: [...positionRows, ...wardRows],
      unitOffices: new Map([
        [
          usd512.key,
          [
            {
              officeTypeId: 'school-board',
              placeholder: false,
              fromPlaceholderEntry: false,
              slug: 'ks-shawnee-mission-usd-512-board-of-education',
              title: 'Shawnee Mission Public Schools Board of Education',
              districtKey: usd512.ownDistrictKey,
              seats: 7,
              bodySize: 7,
              templateKey: 'board-of-education',
              termYears: 4,
              partisan: false,
              schedule: 'ks_school_board',
              trackSet: 'ks_school_nonpartisan',
            },
          ],
        ],
        [
          city1.key,
          [
            {
              officeTypeId: 'city-council',
              placeholder: false,
              fromPlaceholderEntry: false,
              slug: 'ks-sample-city-city-council',
              title: 'Sample City Council',
              districtKey: city1.ownDistrictKey,
              seats: 5,
              bodySize: 5,
              templateKey: 'city-council',
              termYears: 4,
              partisan: false,
              schedule: 'ks_municipal',
              trackSet: 'ks_municipal_nonpartisan',
            },
          ],
        ],
      ]),
    });

    // Neither USD 512 nor Sample City Council is split into per-position offices, so position-less
    // state rosters keep placing all board members onto the whole-unit template office.
    expect(out.replacedPlaceholders).toEqual([]);
    expect(out.offices).toHaveLength(0);
  });

  it('resolves 5-digit county and 7-digit school district ward keys for ballot-derived offices', () => {
    const county = unit('census:990001', 'county', 'Fixture County', {
      countyGeoid: '99001',
      placeGeoid: null,
      ownDistrictKey: 'tiger:county:99001',
      exactViaKeys: ['tiger:county:99001'],
    });
    const school = unit('census:990010', 'school_district', 'Fixture Unified School District', {
      countyGeoid: '99001',
      placeGeoid: null,
      ownDistrictKey: 'tiger:unsd:9900010',
      exactViaKeys: ['tiger:unsd:9900010'],
    });

    const out = plan({
      units: new Map([
        [county.key, county],
        [school.key, school],
      ]),
      rows: [
        row(
          county.key,
          'county-commission',
          'Precinct 1',
          'Fixture County Commissioner, Precinct 1',
        ),
        row(
          county.key,
          'county-commission',
          'Precinct 2',
          'Fixture County Commissioner, Precinct 2',
        ),
        row(school.key, 'school-board', 'Zone 1', 'Fixture Unified School Board, Zone 1'),
      ],
      wards: new Set([
        'ward:99001:precinct-1',
        'ward:99001:county-commission:precinct-2',
        'ward:9900010:zone-1',
      ]),
    });

    expect(out.fallbackPlans).toEqual([]);
    expect(out.offices.map((o) => [o.office_type_id, o.district_key])).toEqual([
      ['county-commission', 'ward:99001:precinct-1'],
      ['county-commission', 'ward:99001:county-commission:precinct-2'],
      ['school-board', 'ward:9900010:zone-1'],
    ]);
  });

  it('resolves statewide county judicial labels (including multi-word counties) and congressional district regents', () => {
    const waDistricts = [
      { source_key: 'tiger:state:53', name: 'Washington' },
      { source_key: 'tiger:county:53005', name: 'Benton County' },
      { source_key: 'tiger:county:53019', name: 'Ferry County' },
      { source_key: 'tiger:county:53021', name: 'Franklin County' },
      { source_key: 'tiger:county:53051', name: 'Pend Oreille County' },
      { source_key: 'tiger:county:53063', name: 'Spokane County' },
      { source_key: 'tiger:county:53065', name: 'Stevens County' },
    ];
    expect(resolveStateNamedArea('Spokane County, Position 5', '53', waDistricts)).toEqual({
      kind: 'counties',
      countyKeys: ['tiger:county:53063'],
    });
    expect(
      resolveStateNamedArea('Benton and Franklin Counties, Position 1', '53', waDistricts),
    ).toEqual({
      kind: 'counties',
      countyKeys: ['tiger:county:53005', 'tiger:county:53021'],
    });
    expect(
      resolveStateNamedArea(
        'Ferry, Pend Oreille and Stevens Counties, Position 2',
        '53',
        waDistricts,
      ),
    ).toEqual({
      kind: 'counties',
      countyKeys: ['tiger:county:53019', 'tiger:county:53051', 'tiger:county:53065'],
    });
    expect(resolveStateNamedArea('Position 5', '53', waDistricts)).toBeNull();

    const coDistricts = [
      { source_key: 'tiger:state:08', name: 'Colorado' },
      { source_key: 'tiger:cd:0803', name: 'Congressional District 3' },
    ];
    expect(resolveStateNamedArea('Congressional District 3', '08', coDistricts)).toEqual({
      kind: 'exact',
      districtKey: 'tiger:cd:0803',
    });

    const stateUnit = unit('state:WA', 'county', 'Washington', {
      countyGeoid: null,
      placeGeoid: null,
      ownDistrictKey: 'tiger:state:53',
      exactViaKeys: ['tiger:state:53'],
    });
    const out = plan({
      state: 'WA',
      units: new Map([[stateUnit.key, stateUnit]]),
      rows: [
        row(
          stateUnit.key,
          'trial-judge',
          'Spokane County, Position 5',
          'Superior Court Judge, Spokane County, Position 5',
        ),
        row(
          stateUnit.key,
          'trial-judge',
          'Ferry, Pend Oreille and Stevens Counties, Position 2',
          'Superior Court Judge, Ferry, Pend Oreille and Stevens Counties, Position 2',
        ),
      ],
      stateDistricts: waDistricts,
    });
    expect(out.fallbackPlans).toEqual([
      expect.objectContaining({
        key: 'parent_fallback:state:WA:ferry-pend-oreille-and-stevens-counties-position-2',
        viaKeys: ['tiger:county:53019', 'tiger:county:53051', 'tiger:county:53065'],
      }),
      expect.objectContaining({
        key: 'parent_fallback:state:WA:spokane-county-position-5',
        ownDistrictKey: 'tiger:county:53063',
        viaKeys: ['tiger:county:53063'],
        wholeUnitVoters: true,
      }),
    ]);

    expect(
      targetWardUnitGeoid({
        jurisdictionKind: 'state',
        countyGeoid: null,
        placeGeoid: null,
        ownDistrictKey: 'tiger:state:31',
      }),
    ).toBe('31');
    expect(
      targetWardUnitGeoid({
        jurisdictionKind: 'township',
        countyGeoid: '44003',
        placeGeoid: null,
        ownDistrictKey: 'tiger:cousub:4400318640',
      }),
    ).toBe('4400318640');
  });
});
