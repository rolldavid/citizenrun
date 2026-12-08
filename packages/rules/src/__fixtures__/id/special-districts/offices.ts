// The Idaho special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'special_district',
    schedule,
    trackSet: 'id_district_nonpartisan',
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}

/** A water and/or sewer district director: elected in May of odd years (42-3211). */
export const WATER_SEWER_DIRECTOR = office(
  'water-sewer-district-directors',
  'water-district-board',
  'id_district_may_odd',
  6,
);

/** A library district trustee: elected in May of odd years (33-2715). */
export const LIBRARY_TRUSTEE = office(
  'library-district-trustees',
  'special-district-other',
  'id_district_may_odd',
  4,
);

/** A fire protection district commissioner: elected in November of odd years (31-1410). */
export const FIRE_COMMISSIONER = office(
  'fire-protection-district-commissioners',
  'fire-district-board',
  'id_district_november_odd',
  4,
);

/** A cemetery maintenance district commissioner: elected in November of odd years (27-111). */
export const CEMETERY_COMMISSIONER = office(
  'cemetery-maintenance-district-commissioners',
  'special-district-other',
  'id_district_november_odd',
  4,
);

/** A countywide highway district commissioner: elected at the even-year general election (40-1404). */
export const COUNTYWIDE_HIGHWAY_COMMISSIONER = office(
  'countywide-highway-district-commissioners',
  'special-district-other',
  'id_district_general_even',
  4,
);
