// The municipal family's offices the Rhode Island fixtures run the part on, as
// data/templates/ri/municipal.yaml writes them: one office of each track set, the partisan ones on
// a party primary and as independents, the nonpartisan ones on the November election. Not a
// fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  partisan: boolean,
  schedule: string,
  trackSet: string,
): FixtureOffice {
  return { templateKey, officeTypeId, jurisdictionKind, partisan, schedule, trackSet };
}

export const EAST_GREENWICH_COUNCIL = office(
  'east-greenwich-council',
  'township-board',
  'township',
  true,
  'ri_muni_partisan',
  'ri_muni_partisan',
);
export const GLOCESTER_CLERK = office(
  'glocester-clerk',
  'township-officer',
  'township',
  true,
  'ri_muni_partisan',
  'ri_muni_partisan',
);
export const CRANSTON_WARD = office(
  'cranston-council-ward',
  'city-council',
  'city',
  true,
  'ri_muni_partisan',
  'ri_muni_partisan',
);
export const CRANSTON_AT_LARGE = office(
  'cranston-council-at-large',
  'city-council',
  'city',
  true,
  'ri_muni_partisan',
  'ri_muni_city_partisan',
);
export const CRANSTON_MAYOR = office(
  'cranston-mayor',
  'mayor',
  'city',
  true,
  'ri_muni_partisan_2024',
  'ri_muni_city_partisan',
);
export const WARWICK_MAYOR = office(
  'warwick-mayor',
  'mayor',
  'city',
  true,
  'ri_muni_partisan',
  'ri_muni_city_partisan',
);
export const PROVIDENCE_MAYOR = office(
  'providence-mayor',
  'mayor',
  'city',
  true,
  'ri_muni_partisan_2022',
  'ri_muni_providence_partisan',
);
export const MIDDLETOWN_COUNCIL = office(
  'middletown-council',
  'township-board',
  'township',
  false,
  'ri_muni_nonpartisan',
  'ri_muni_nonpartisan',
);
export const CENTRAL_FALLS_AT_LARGE = office(
  'central-falls-council-at-large',
  'city-council',
  'city',
  false,
  'ri_muni_nonpartisan',
  'ri_muni_city_nonpartisan',
);
export const CENTRAL_FALLS_MAYOR = office(
  'central-falls-mayor',
  'mayor',
  'city',
  false,
  'ri_muni_nonpartisan_2024',
  'ri_muni_city_nonpartisan',
);
export const EAST_PROVIDENCE_MAYOR = office(
  'east-providence-mayor',
  'mayor',
  'city',
  false,
  'ri_muni_nonpartisan_2022',
  'ri_muni_city_nonpartisan',
);
export const NEWPORT_AT_LARGE = office(
  'newport-council-at-large',
  'city-council',
  'city',
  false,
  'ri_muni_nonpartisan',
  'ri_muni_newport_nonpartisan',
);
export const WOONSOCKET_MAYOR = office(
  'woonsocket-mayor',
  'mayor',
  'city',
  false,
  'ri_muni_nonpartisan',
  'ri_muni_woonsocket_nonpartisan',
);

/** Biennial offices and the Providence mayor in the charter election years only. */
const BIENNIAL_PARTISAN: readonly FixtureOffice[] = [
  EAST_GREENWICH_COUNCIL,
  GLOCESTER_CLERK,
  CRANSTON_WARD,
  CRANSTON_AT_LARGE,
  WARWICK_MAYOR,
];

export function partisanOffices(year: number): readonly FixtureOffice[] {
  return (year - 1982) % 4 === 0 ? [...BIENNIAL_PARTISAN, PROVIDENCE_MAYOR] : BIENNIAL_PARTISAN;
}

/** One office of each nonpartisan track set. */
export const NONPARTISAN_OFFICES: readonly FixtureOffice[] = [
  MIDDLETOWN_COUNCIL,
  CENTRAL_FALLS_AT_LARGE,
  NEWPORT_AT_LARGE,
  WOONSOCKET_MAYOR,
];

/** Alternates the two primary parties over a list of offices. */
export const partyOf = (index: number): string => (index % 2 === 0 ? 'democratic' : 'republican');
