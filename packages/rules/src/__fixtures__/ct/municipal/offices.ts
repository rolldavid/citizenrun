// The town, city and registrar offices the municipal family's fixtures run the rules on, with
// every OfficeRef key the part reads. Each partisan office type of the family has a case, so each
// has a party-primary and an independent filer (TEST-deadline-rules).
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  officeTypeId: string,
  templateKey: string,
  jurisdictionKind: 'township' | 'city',
  schedule: string,
  trackSet: string,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

const NOVEMBER = 'ct_muni_november';
const MAY = 'ct_muni_may';
const PARTISAN = 'ct_muni_partisan';
const REGISTRAR = 'ct_muni_registrar';

export const FIRST_SELECTMAN = office(
  'township-board',
  'town-first-selectman',
  'township',
  NOVEMBER,
  PARTISAN,
  2,
);
export const TOWN_CLERK = office('township-officer', 'town-clerk', 'township', NOVEMBER, PARTISAN, null);
export const MAYOR = office('mayor', 'hartford-mayor', 'city', NOVEMBER, PARTISAN, 4);
export const ALDERMEN = office('city-council', 'waterbury-aldermen', 'city', NOVEMBER, PARTISAN, 2);
export const CITY_CLERK = office('city-officer', 'waterbury-city-clerk', 'city', NOVEMBER, PARTISAN, 2);

/** One office of each partisan type of the family, on the November date. */
export const NOVEMBER_OFFICES: readonly FixtureOffice[] = [
  FIRST_SELECTMAN,
  TOWN_CLERK,
  MAYOR,
  ALDERMEN,
  CITY_CLERK,
];

/** A town on the May date (Union), the only town type the template places there. */
export const MAY_FIRST_SELECTMAN = office(
  'township-board',
  'union-first-selectman',
  'township',
  MAY,
  PARTISAN,
  2,
);
export const MAY_TOWN_CLERK = office('township-officer', 'union-clerk', 'township', MAY, PARTISAN, null);
export const MAY_OFFICES: readonly FixtureOffice[] = [MAY_FIRST_SELECTMAN, MAY_TOWN_CLERK];

/** The registrars of voters of a town and of a city, elected at the state election. */
export const TOWN_REGISTRARS = office(
  'township-officer',
  'town-registrars',
  'township',
  REGISTRAR,
  REGISTRAR,
  2,
);
export const CITY_REGISTRARS = office(
  'city-officer',
  'city-registrars',
  'city',
  REGISTRAR,
  REGISTRAR,
  2,
);
export const REGISTRAR_OFFICES: readonly FixtureOffice[] = [TOWN_REGISTRARS, CITY_REGISTRARS];

/** A fixture case id part for an office: its template key. */
export const caseKey = (o: FixtureOffice): string => o.templateKey;
