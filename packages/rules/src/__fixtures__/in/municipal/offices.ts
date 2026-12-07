// The offices Indiana's municipal family fixtures run its part on, with every OfficeRef key the part
// reads: a city's offices (Fort Wayne city, Allen County), a town of 3,500 or more (Huntertown
// town), a town of fewer (Grabill town), and a township's trustee and board (Allen County).
import type { OfficeRef, RulesFixture } from '../../../types.ts';

/** Every key the part reads but the state and the derived cycle, so a test can complete it. */
type FixtureOffice = Omit<OfficeRef, 'state' | 'derivedCycle'>;

const ALLEN_COUNTY = '18003';

function cityOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'in_muni_municipal',
    trackSet: 'in_muni_partisan',
    termYears: null,
    staggerGroup: null,
    countyGeoid: ALLEN_COUNTY,
    partisan: true,
    payAnnualCents: null,
    population: 273203,
  };
}

function townOffice(
  templateKey: string,
  officeTypeId: string,
  population: number,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'in_muni_town',
    trackSet: 'in_muni_town_partisan',
    termYears,
    staggerGroup: null,
    countyGeoid: ALLEN_COUNTY,
    partisan: true,
    payAnnualCents: null,
    population,
  };
}

function townshipOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'township',
    schedule: 'in_muni_township',
    trackSet: 'in_muni_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: ALLEN_COUNTY,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  cityMayor: cityOffice('city-mayor', 'mayor'),
  cityCommonCouncil: cityOffice('city-common-council', 'city-council'),
  cityClerk: cityOffice('city-clerk', 'city-officer'),
  townCouncilLarge: townOffice('town-council', 'city-council', 11481, 4),
  townClerkTreasurerLarge: townOffice('town-clerk-treasurer', 'city-officer', 11481, null),
  townCouncilSmall: townOffice('town-council', 'city-council', 1162, 4),
  townshipTrustee: townshipOffice('township-trustee', 'township-officer'),
  townshipBoard: townshipOffice('township-board', 'township-board'),
} as const satisfies Record<string, FixtureOffice & RulesFixture['cases'][number]['office']>;
