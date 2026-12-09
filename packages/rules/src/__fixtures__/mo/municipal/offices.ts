// The offices Missouri's municipal family fixtures run its part on, with every OfficeRef key the part
// reads: a village's board of trustees (Plato village), a city's council placeholder (Houston city)
// and a township's trustee and board members (Cass township), all of Texas County, and the City of
// St. Louis's president of the board of aldermen.
import type { OfficeRef, RulesFixture } from '../../../types.ts';

/** Every key the part reads but the state and the derived cycle, so a test can complete it. */
type FixtureOffice = Omit<OfficeRef, 'state' | 'derivedCycle'>;

const TEXAS_COUNTY = '29215';
const ST_LOUIS_CITY = '29510';

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  schedule: string,
  termYears: number | null,
  population: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet: 'mo_muni_nonpartisan',
    termYears,
    staggerGroup: null,
    countyGeoid: TEXAS_COUNTY,
    partisan: null,
    payAnnualCents: null,
    population,
  };
}

export const MUNICIPAL_OFFICES = {
  villageBoard: office('village-board-of-trustees', 'city-council', 'city', 'mo_muni_april', 2, 89),
  cityCouncil: office('city-council', 'city-council', 'city', 'mo_muni_april', null, 2191),
  cityMayor: office('city-mayor', 'mayor', 'city', 'mo_muni_april', null, 2191),
  townshipTrustee: office(
    'township-trustee',
    'township-officer',
    'township',
    'mo_muni_township',
    null,
    1135,
  ),
  townshipClerk: office(
    'township-clerk',
    'township-officer',
    'township',
    'mo_muni_township',
    null,
    1135,
  ),
  townshipBoard: office('township-board', 'township-board', 'township', 'mo_muni_township', null, 1135),
  stLouisBoardPresident: {
    templateKey: 'st-louis-board-president',
    officeTypeId: 'city-officer',
    jurisdictionKind: 'city',
    schedule: 'mo_muni_stl_president',
    trackSet: 'mo_muni_stl',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: ST_LOUIS_CITY,
    partisan: null,
    payAnnualCents: null,
    population: 279695,
  },
  stLouisMayor: {
    templateKey: 'st-louis-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    schedule: 'mo_muni_stl_mayor',
    trackSet: 'mo_muni_stl',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: ST_LOUIS_CITY,
    partisan: null,
    payAnnualCents: null,
    population: 279695,
  },
  stLouisAlderpersonWard1: {
    templateKey: 'st-louis-alderperson-ward-1',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'mo_muni_stl_mayor',
    trackSet: 'mo_muni_stl',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: ST_LOUIS_CITY,
    partisan: null,
    payAnnualCents: null,
    population: 279695,
  },
  stLouisAlderpersonWard2: {
    templateKey: 'st-louis-alderperson-ward-2',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'mo_muni_stl_president',
    trackSet: 'mo_muni_stl',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: ST_LOUIS_CITY,
    partisan: null,
    payAnnualCents: null,
    population: 279695,
  },
} as const satisfies Record<string, FixtureOffice & RulesFixture['cases'][number]['office']>;
