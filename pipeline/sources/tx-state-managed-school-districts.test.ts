import { describe, expect, it } from 'vitest';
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
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';

function txSchoolFixture(name: string): {
  unit: BJurisdiction;
  office: BOffice;
  ref: OfficeRefRow;
} {
  const unit: BJurisdiction = {
    source_key: 'census:481234',
    slug: 'tx-fixture-isd',
    state: 'TX',
    kind: 'school_district',
    name,
    parent_key: null,
    census_id: '481234',
    census_active: true,
    website: 'https://fixture-isd.example.org/',
    population: null,
    population_year: null,
    budget_cents: null,
    budget_year: null,
    budget_source_url: null,
    label_point: null,
    field_meta: {},
    origin: { created_by: 'bundle', key: 'census:481234', datasets: ['census-gus'] },
  };
  const slug = 'tx-fixture-isd-board-of-trustees';
  const office: BOffice = {
    source_key: slug,
    slug,
    title: `${name} Board of Trustees`,
    office_type_id: 'school-board',
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:unsd:4819700',
    seats: 7,
    body_size: 7,
    term_years: 4,
    term_limit_years: null,
    partisan: false,
    pay_annual_cents: null,
    pay_note: null,
    filing_fee_cents: null,
    filing_signature_count: null,
    filing_url: null,
    filing_url_label: null,
    body_page_url: null,
    meeting_times: null,
    placeholder: false,
    field_meta: {},
    origin: { created_by: 'bundle', key: slug, datasets: ['templates'] },
  };
  const ref: OfficeRefRow = {
    slug,
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: 'school_district',
    office_type_id: 'school-board',
    district_key: 'tiger:unsd:4819700',
    seats: 7,
    body_size: 7,
    template_seats: 7,
    template_key: 'tx-isd-board',
    origin: 's04-expand',
    party: null,
    stagger_group: null,
    schedule: null,
  };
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
