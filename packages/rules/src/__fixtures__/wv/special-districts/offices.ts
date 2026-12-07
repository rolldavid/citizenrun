// The West Virginia special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** Cabell County's two conservation district supervisors (Guyan district), elected one at a time (19-21A-6). */
export const CABELL_SUPERVISORS: FixtureOffice = {
  templateKey: 'guyan-conservation-cabell-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'wv_district_primary_day',
  trackSet: 'wv_district_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The park district's commissioners first elected in 2024 (1925 Acts ch. 26, § 2(b)(1)(I)). */
export const PARK_COMMISSIONERS_2024: FixtureOffice = {
  templateKey: 'greater-huntington-park-commissioners-2024-class',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'wv_district_primary_day',
  trackSet: 'wv_district_nonpartisan',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** The park district's commissioners first elected in 2026 (1925 Acts ch. 26, § 2(b)(1)(J)). */
export const PARK_COMMISSIONERS_2026: FixtureOffice = {
  ...PARK_COMMISSIONERS_2024,
  templateKey: 'greater-huntington-park-commissioners-2026-class',
};
