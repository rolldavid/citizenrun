import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema, BOfficeSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  TX_EXCLUDED_DISTRICT_NAMES,
  TX_EXCLUDED_DISTRICT_NUMBERS,
} from './state-local-rosters/tx-tea-school-boards.ts';
import {
  TX_STATE_MANAGED_SCHOOL_DISTRICTS,
  TX_STATE_MANAGED_TEA_NUMBERS,
  isTxStateManagedSchoolDistrict,
  normalizeTxSchoolDistrictName,
} from './tx-state-managed-school-districts.ts';
import { schoolBoardOffice } from '../stages/local/school-boards.ts';
import { OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';

function txSchoolFixture(name: string): {
  unit: BJurisdiction;
  office: BOffice;
  ref: OfficeRefRow;
} {
  const unit: BJurisdiction = BJurisdictionSchema.parse({
    source_key: 'census:481234',
    state: 'TX',
    kind: 'school_district',
    name,
    parent_key: null,
    census_id: '481234',
    census_active: true,
    timezone: 'America/Chicago',
    website: 'https://fixture-isd.example.org/',
    population: null,
    budget_cents: null,
    budget_year: null,
    label_lng: -97.0,
    label_lat: 30.0,
    field_meta: {},
  });
  const slug = 'tx-fixture-isd-board-of-trustees';
  const office: BOffice = BOfficeSchema.parse({
    source_key: slug,
    slug,
    title: `${name} Board of Trustees`,
    office_type_id: 'school-board',
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:unsd:4819700',
    seats: 7,
    body_size: 7,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: false,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    placeholder: false,
    field_meta: {},
  });
  const ref: OfficeRefRow = OfficeRefRowSchema.parse({
    slug,
    identity: `${unit.source_key}|tx-isd-board|tiger:unsd:4819700`,
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: 'school_district',
    office_type_id: 'school-board',
    district_key: 'tiger:unsd:4819700',
    county_geoid: '48001',
    seats: 7,
    body_size: 7,
    template_seats: 7,
    template_key: 'tx-isd-board',
    origin: 's04-expand',
    party: null,
    party_selection: null,
    partisan: false,
    stagger: [],
    stagger_group: null,
    schedule: null,
    track_set: null,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    population: null,
  });
  return { unit, office, ref };
}

describe('Texas state-managed school district exclusion list', () => {
  it('lists all eight TEA state-managed Texas school districts and shares them with AskTED exclusions', () => {
    expect(TX_STATE_MANAGED_SCHOOL_DISTRICTS).toHaveLength(8);
    expect(TX_STATE_MANAGED_TEA_NUMBERS.size).toBe(8);
    for (const district of TX_STATE_MANAGED_SCHOOL_DISTRICTS) {
      expect(TX_EXCLUDED_DISTRICT_NUMBERS.has(district.teaNumber)).toBe(true);
      expect(TX_EXCLUDED_DISTRICT_NAMES.has(district.shortName.toUpperCase())).toBe(true);
      expect(isTxStateManagedSchoolDistrict({ state: 'TX', unitName: district.shortName })).toBe(
        true,
      );
      expect(isTxStateManagedSchoolDistrict({ state: 'TX', unitName: district.fullName })).toBe(
        true,
      );
      expect(
        isTxStateManagedSchoolDistrict({ state: 'TX', teaDistrictNumber: district.teaNumber }),
      ).toBe(true);
    }
  });

  it('normalizes ISD and Independent School District spellings and scopes strictly to TX', () => {
    expect(normalizeTxSchoolDistrictName('Fort Worth Independent School District')).toBe(
      'fort worth isd',
    );
    expect(normalizeTxSchoolDistrictName('FORT WORTH I.S.D. Board of Trustees')).toBe(
      'fort worth isd',
    );
    expect(
      isTxStateManagedSchoolDistrict({
        state: 'TX',
        unitName: 'Fort Worth Independent School District',
      }),
    ).toBe(true);
    expect(
      isTxStateManagedSchoolDistrict({
        state: 'CA',
        unitName: 'Beaumont Independent School District',
      }),
    ).toBe(false);
    expect(
      isTxStateManagedSchoolDistrict({
        state: 'TX',
        unitName: 'Austin Independent School District',
      }),
    ).toBe(false);
  });

  it('prevents schoolBoardOffice from accepting any of the eight TX state-managed districts while accepting regular TX ISDs', () => {
    for (const district of TX_STATE_MANAGED_SCHOOL_DISTRICTS) {
      const { unit, office, ref } = txSchoolFixture(district.fullName);
      expect(schoolBoardOffice('TX', ref, office, unit)).toBe(false);
    }
    const regular = txSchoolFixture('Austin Independent School District');
    expect(schoolBoardOffice('TX', regular.ref, regular.office, regular.unit)).toBe(true);
  });
});
