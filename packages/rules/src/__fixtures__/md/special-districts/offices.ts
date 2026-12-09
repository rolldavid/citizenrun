// The Maryland special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['contests'][number]['office'];

/** The Friendship Heights Village Council (Montgomery County Code § 66-4). */
export const FRIENDSHIP_HEIGHTS_COUNCIL: FixtureOffice = {
  templateKey: 'friendship-heights-village-council',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'md_district_friendship_heights',
  trackSet: 'md_district_special_tax_area',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '24031',
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** The Drummond Citizens' Committee (Montgomery County Code § 65-5). */
export const DRUMMOND_COMMITTEE: FixtureOffice = {
  templateKey: 'drummond-citizens-committee',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'md_district_drummond',
  trackSet: 'md_district_special_tax_area',
  termYears: 1,
  staggerGroup: null,
  countyGeoid: '24031',
  partisan: null,
  payAnnualCents: null,
  population: null,
};
