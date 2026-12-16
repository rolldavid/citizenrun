// The Oregon special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  trackSet: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'special_district',
    schedule,
    trackSet,
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}

/** A rural fire protection district director: elected at the regular district election (478.210). */
export const FIRE_DIRECTOR = office(
  'rural-fire-protection-district-directors',
  'fire-district-board',
  'or_district_may_odd',
  'or_district_nonpartisan',
);

/** A domestic water supply district commissioner (264.410). */
export const WATER_COMMISSIONER = office(
  'domestic-water-supply-district-commissioners',
  'water-district-board',
  'or_district_may_odd',
  'or_district_nonpartisan',
);

/** A library district board member (357.226, 357.236). */
export const LIBRARY_BOARD_MEMBER = office(
  'library-district-board',
  'special-district-other',
  'or_district_may_odd',
  'or_district_nonpartisan',
);

/** A people's utility district director: elected at the general election (261.410, 261.420). */
export const PUD_DIRECTOR = office(
  'peoples-utility-district-directors',
  'public-power-board',
  'or_district_general_even',
  'or_district_pud',
);
