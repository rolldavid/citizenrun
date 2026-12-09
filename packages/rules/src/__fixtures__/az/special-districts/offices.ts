// The Arizona special-district offices the family's fixtures run the rules on.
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
    trackSet: 'az_district_nonpartisan',
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}

/** A county island fire district board member: the general election of even years (48-802, 48-852). */
export const FIRE_BOARD_MEMBER = office(
  'county-island-fire-district-board',
  'fire-district-board',
  'az_district_fire',
  4,
);

/** A hospital district director: the general election of even years (48-1908). */
export const HOSPITAL_DIRECTOR = office(
  'hospital-district-directors',
  'hospital-district-board',
  'az_district_hospital',
  4,
);

/** A special health care district director: the single election date of 16-204 (48-5503). */
export const HEALTH_CARE_DIRECTOR = office(
  'maricopa-special-health-care-district-directors',
  'hospital-district-board',
  'az_district_general',
  4,
);
