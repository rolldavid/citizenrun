import { describe, expect, it } from 'vitest';
import { OfficeRefRowSchema, toRulesOfficeRef } from './office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from './office-ref.ts';

const ROW: OfficeRefRow = {
  slug: 'zz-fixture-county-sheriff',
  identity: 'census:990001|sheriff|tiger:county:99001',
  origin: 's04-expand',
  template_key: 'sheriff',
  office_type_id: 'sheriff',
  jurisdiction_key: 'census:990001',
  jurisdiction_kind: 'county',
  district_key: 'tiger:county:99001',
  county_geoid: '99001',
  party: null,
  party_selection: null,
  partisan: true,
  schedule: 'zz_county_general',
  track_set: 'zz_partisan',
  stagger: [],
  stagger_group: null,
  seats: 1,
  body_size: null,
  term_years: 4,
  pay_annual_cents: null,
  pay_range: null,
  template_seats: null,
  population: null,
};

const CYCLE: DerivedCycleRow = {
  first: 2024,
  every: 4,
  citation: {
    citation: 'Certified results, 2024-11-05 general',
    sourceUrl: 'https://example.test/zz/results/2024-general',
    quote: 'Fixture Winner 1800',
    validFrom: '2024-11-05',
    validTo: null,
  },
  result_key: 'zz-fixture-county-sheriff|2024-11-05|general|',
  checked_at: '2026-11-01T00:00:00.000Z',
};

describe('office reference rows', () => {
  it('exposes the office district only for Wisconsin rules that check it', () => {
    const school = { ...ROW, template_key: 'school-board', district_key: 'tiger:unsd:5502460' };
    const council = {
      ...ROW,
      template_key: 'wi-muni-city-alderpersons',
      district_key: 'ward:5501234:district-1',
    };
    for (const row of [school, council]) {
      expect(toRulesOfficeRef(row, 'WI').districtKey).toBe(row.district_key);
      expect(toRulesOfficeRef(row, 'VT')).not.toHaveProperty('districtKey');
    }
    expect(toRulesOfficeRef(ROW, 'WI')).not.toHaveProperty('districtKey');
  });

  it('passes the district key to Nebraska educational service unit boards', () => {
    const row = {
      ...ROW,
      schedule: 'ne_school_esu',
      track_set: 'ne_school_general_filing',
      template_key: 'esu-board-8-districts',
      district_key: 'ward:census:117450:district-1',
    };
    expect(toRulesOfficeRef(row, 'NE').districtKey).toBe(row.district_key);
    expect(toRulesOfficeRef({ ...row, schedule: 'ne_school_board' }, 'NE')).not.toHaveProperty(
      'districtKey',
    );
    expect(toRulesOfficeRef(row, 'VT')).not.toHaveProperty('districtKey');
  });

  it('passes the exact village district to New York without changing unrelated references', () => {
    const row = {
      ...ROW,
      track_set: 'ny_muni_village',
      template_key: 'village-mayor',
      district_key: 'tiger:place:3620500',
    };
    expect(toRulesOfficeRef(row, 'NY').districtKey).toBe(row.district_key);
    expect(toRulesOfficeRef({ ...row, template_key: 'village-trustees' }, 'NY').districtKey).toBe(
      row.district_key,
    );
    expect(toRulesOfficeRef({ ...row, track_set: 'ny_muni_partisan' }, 'NY')).not.toHaveProperty(
      'districtKey',
    );
    expect(toRulesOfficeRef({ ...row, template_key: 'nyc-mayor' }, 'NY')).not.toHaveProperty(
      'districtKey',
    );
    expect(toRulesOfficeRef(row, 'WI')).not.toHaveProperty('districtKey');
  });

  it('hold up to 1,000 seats and a body of up to 1,000, as B-offices does', () => {
    const seats = OfficeRefRowSchema.shape.seats;
    const bodySize = OfficeRefRowSchema.shape.body_size;
    expect(seats.safeParse(0).success).toBe(false);
    expect(seats.safeParse(1).success).toBe(true);
    expect(seats.safeParse(510).success).toBe(true);
    expect(seats.safeParse(1000).success).toBe(true);
    expect(seats.safeParse(1001).success).toBe(false);
    expect(bodySize.safeParse(null).success).toBe(true);
    expect(bodySize.safeParse(1000).success).toBe(true);
    expect(bodySize.safeParse(1001).success).toBe(false);
  });

  it('carry a derived cycle, null, or none from a row written before it', () => {
    expect(OfficeRefRowSchema.parse(ROW).derived_cycle).toBeUndefined();
    expect(OfficeRefRowSchema.parse({ ...ROW, derived_cycle: null }).derived_cycle).toBeNull();
    expect(OfficeRefRowSchema.parse({ ...ROW, derived_cycle: CYCLE }).derived_cycle).toEqual(CYCLE);
    // A cycle's spacing is a whole number of years within the longest term.
    for (const every of [0, 2.5, 16]) {
      expect(
        OfficeRefRowSchema.safeParse({ ...ROW, derived_cycle: { ...CYCLE, every } }).success,
      ).toBe(false);
    }
    // Its citation is an https source.
    const plain = { ...CYCLE.citation, sourceUrl: 'http://example.test/zz/results' };
    expect(
      OfficeRefRowSchema.safeParse({ ...ROW, derived_cycle: { ...CYCLE, citation: plain } })
        .success,
    ).toBe(false);
  });

  it('carry a page cycle with no result, and a result cycle with its result (D-1016 A2)', () => {
    const page = {
      ...CYCLE,
      citation: {
        ...CYCLE.citation,
        citation: 'Election page, read 2026-12-14',
        sourceUrl: 'https://example.test/zz/elections',
        quote: 'Districts 1 and 3 are elected in 2028.',
        validFrom: '2026-12-14',
      },
      result_key: null,
      basis: 'page' as const,
    };
    const parse = (cycle: unknown) =>
      OfficeRefRowSchema.safeParse({ ...ROW, derived_cycle: cycle }).success;
    expect(parse(page)).toBe(true);
    expect(parse({ ...page, result_key: CYCLE.result_key })).toBe(false);
    expect(parse({ ...CYCLE, result_key: null })).toBe(false);
    expect(parse({ ...CYCLE, basis: 'result', date_schedule: 'zz_uniform_may' })).toBe(true);
    expect(parse({ ...CYCLE, date_schedule: null })).toBe(true);
    expect(parse({ ...CYCLE, date_schedule: 'Not A Schedule' })).toBe(false);
    // The rules read a page cycle as they read a result cycle.
    expect(toRulesOfficeRef({ ...ROW, derived_cycle: page }, 'ZZ').derivedCycle).toEqual({
      first: 2024,
      every: 4,
      citation: page.citation,
    });
  });

  it('give the rules the cycle and its citation, and none without one', () => {
    expect(toRulesOfficeRef(ROW, 'ZZ').derivedCycle).toBeNull();
    expect(toRulesOfficeRef({ ...ROW, derived_cycle: null }, 'ZZ').derivedCycle).toBeNull();
    expect(toRulesOfficeRef({ ...ROW, derived_cycle: CYCLE }, 'ZZ').derivedCycle).toEqual({
      first: 2024,
      every: 4,
      citation: CYCLE.citation,
    });
  });

  it('accepts an optional cited term-start rule', () => {
    const rule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' as const },
      year_offset: 1,
    };
    expect(OfficeRefRowSchema.parse(ROW).term_start).toBeUndefined();
    expect(OfficeRefRowSchema.parse({ ...ROW, term_start: null }).term_start).toBeNull();
    expect(OfficeRefRowSchema.parse({ ...ROW, term_start: rule }).term_start).toEqual(rule);
  });
});

it('exposes known NY legislative district identifiers only for their partisan rules', () => {
  const row: OfficeRefRow = {
    ...ROW,
    origin: 's02-known',
    template_key: null,
    jurisdiction_kind: 'state',
    track_set: 'ny_partisan',
    office_type_id: 'state-house',
    district_key: 'tiger:sldl:36101',
  };
  expect(toRulesOfficeRef(row, 'NY').districtKey).toBe(row.district_key);
  for (const change of [
    { origin: 's04-expand' as const },
    { track_set: 'ny_muni_partisan' },
    { office_type_id: 'us-senate' },
    { template_key: 'other' },
  ])
    expect(toRulesOfficeRef({ ...row, ...change }, 'NY')).not.toHaveProperty('districtKey');
  expect(toRulesOfficeRef(row, 'VT')).not.toHaveProperty('districtKey');
});

it('passes jurisdictionKey and districtKey for CO, MO and ND place-keyed rules', () => {
  const municipal: OfficeRefRow = {
    ...ROW,
    jurisdiction_kind: 'city',
    jurisdiction_key: 'census:080001',
    district_key: 'tiger:place:0820000',
  };
  for (const state of ['CO', 'MO', 'ND']) {
    const ref = toRulesOfficeRef(municipal, state);
    expect(ref.jurisdictionKey).toBe(municipal.jurisdiction_key);
    expect(ref.districtKey).toBe(municipal.district_key);
  }
});

it('passes jurisdictionKey for NY town offices without exposing unrelated districtKey', () => {
  const nyTown: OfficeRefRow = {
    ...ROW,
    jurisdiction_kind: 'township',
    jurisdiction_key: 'census:170911',
    district_key: 'tiger:cousub:3606580258',
    schedule: 'ny_muni_town',
    track_set: 'ny_muni_partisan',
    template_key: 'town-supervisor',
  };
  const ref = toRulesOfficeRef(nyTown, 'NY');
  expect(ref.jurisdictionKey).toBe('census:170911');
  expect(ref).not.toHaveProperty('districtKey');
});

it('passes jurisdictionKey for the villages of VT, whose charters name their day', () => {
  const village: OfficeRefRow = {
    ...ROW,
    jurisdiction_kind: 'city',
    jurisdiction_key: 'census:205556',
    schedule: 'vt_muni_village',
    track_set: 'vt_muni_local',
    template_key: 'village-clerk',
  };
  const ref = toRulesOfficeRef(village, 'VT');
  expect(ref.jurisdictionKey).toBe('census:205556');
  expect(ref).not.toHaveProperty('districtKey');
  expect(
    toRulesOfficeRef({ ...village, schedule: 'vt_muni_town_meeting' }, 'VT'),
  ).not.toHaveProperty('jurisdictionKey');
});

it('passes jurisdictionKey for MA town offices on ma_muni_town_annual without exposing districtKey', () => {
  const maTown: OfficeRefRow = {
    ...ROW,
    jurisdiction_kind: 'township',
    jurisdiction_key: 'census:204629',
    district_key: 'tiger:cousub:2502144105',
    schedule: 'ma_muni_town_annual',
    track_set: 'ma_muni_town_nomination',
    template_key: 'town-select-board',
  };
  const ref = toRulesOfficeRef(maTown, 'MA');
  expect(ref.jurisdictionKey).toBe('census:204629');
  expect(ref).not.toHaveProperty('districtKey');
});
