// The city and township offices the municipal family's fixtures run the rules on, with every
// OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function cityOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  population: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'nd_muni_city',
    trackSet: 'nd_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: false,
    payAnnualCents: null,
    population,
  };
}

/** A small city's mayor on the type's default entry (Mapleton, Cass County). */
export const MAYOR = cityOffice('mayor', 'mayor', '38017', 1476);
/** The governing body's placeholder office: no stagger group and no term on the office. */
export const GOVERNING_BODY: FixtureOffice = {
  ...cityOffice('city-governing-body', 'city-council', '38017', 1476),
  termYears: null,
};
/** Fargo's mayor, elected in 2026 and every fourth year after. */
export const FARGO_MAYOR: FixtureOffice = {
  ...cityOffice('fargo-mayor', 'mayor', '38017', 136285),
  staggerGroup: 'A',
};
/** Bismarck's board of city commissioners, half elected at each city election. */
export const BISMARCK_COMMISSION = cityOffice(
  'bismarck-city-commissioners',
  'city-council',
  '38015',
  77772,
);

/** A township supervisor on the annual meeting (Menoken township, Burleigh County). */
export const TOWNSHIP_SUPERVISORS: FixtureOffice = {
  templateKey: 'township-supervisors',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  schedule: 'nd_muni_township_meeting',
  trackSet: 'nd_muni_meeting',
  termYears: 3,
  staggerGroup: 'A',
  countyGeoid: '38015',
  partisan: null,
  payAnnualCents: null,
  population: 177,
};
