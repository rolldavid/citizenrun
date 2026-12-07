// The Colorado special-district offices the family's rules are run on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A fire protection district's board: five directors, nonpartisan, four-year terms (32-1-305, 32-1-305.5). */
export const FIRE_PROTECTION_DISTRICT_BOARD: FixtureOffice = {
  templateKey: 'fire-protection-district-board',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'co_district_regular',
  trackSet: 'co_district_self_nomination',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A Regional Transportation District director, nominated by petition (32-9-111 (5)(a)). */
export const RTD_DIRECTOR: FixtureOffice = {
  templateKey: 'rtd-director',
  officeTypeId: 'transit-board',
  jurisdictionKind: 'special_district',
  schedule: 'co_district_rtd',
  trackSet: 'co_district_rtd_petition',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};
