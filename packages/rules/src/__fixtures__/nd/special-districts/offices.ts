// The special-district offices the family's fixtures run the rules on, with every OfficeRef key
// the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  trackSet: string,
  termYears: number,
  staggerGroup: string | null,
  partisan: boolean | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'special_district',
    schedule,
    trackSet,
    termYears,
    staggerGroup,
    countyGeoid: null,
    partisan,
    payAnnualCents: null,
    population: null,
  };
}

/** Bowman County's Southwest Water Authority director: elected at the primary in 2002 + 4k (61-24.5-08). */
export const SWA_BOWMAN_DIRECTOR = office(
  'southwest-water-authority-bowman-director',
  'water-district-board',
  'nd_district_primary',
  'nd_district_county_petition',
  4,
  'A',
  false,
);
/** Adams County's director: a two-year term from 2002, then 2004 + 4k (61-24.5-08). */
export const SWA_ADAMS_DIRECTOR = office(
  'southwest-water-authority-adams-director',
  'water-district-board',
  'nd_district_primary',
  'nd_district_county_petition',
  4,
  'A',
  false,
);
/** The Dickinson director of the 2004 + 4k group, elected at the city election (61-24.5-07). */
export const SWA_DICKINSON_DIRECTOR = office(
  'southwest-water-authority-dickinson-directors',
  'water-district-board',
  'nd_district_city',
  'nd_district_city_petition',
  4,
  'B',
  false,
);
/** A Fargo Park District commissioner, elected at the city election (40-49-07). */
export const FARGO_PARK_COMMISSIONER = office(
  'fargo-park-commissioners',
  'special-district-other',
  'nd_district_city',
  'nd_district_city_petition',
  4,
  null,
  null,
);
/** A soil conservation district supervisor, elected at the general election (4.1-20-17). */
export const SOIL_SUPERVISOR = office(
  'soil-conservation-district-supervisors',
  'soil-water-conservation-board',
  'nd_district_general',
  'nd_district_soil_petition',
  6,
  null,
  false,
);
