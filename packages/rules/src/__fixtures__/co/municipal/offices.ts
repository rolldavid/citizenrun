// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a statutory town's mayor and board of trustees (data/templates/co/municipal.yaml; Lyons is
// in the fifth group of names and Wellington in the eighth).
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['contests'][number]['office'];
type Contest = RulesFixture['contests'][number];

function townOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'co_muni_town',
    trackSet: 'co_muni_town_petition',
    termYears: 2,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  'town-mayor-5': townOffice('town-mayor-5', 'mayor'),
  'town-trustees-5': townOffice('town-trustees-5', 'city-council'),
  'town-mayor-8': townOffice('town-mayor-8', 'mayor'),
  'town-trustees-8': townOffice('town-trustees-8', 'city-council'),
} as const satisfies Record<string, FixtureOffice>;

/** One contest expectation per named office for the town's regular election, with one quote. */
export function regularElection(
  prefix: string,
  offices: readonly (keyof typeof MUNICIPAL_OFFICES)[],
  election: ContestRef,
  quote: string,
): Contest[] {
  return offices.map((name) => ({
    id: `${prefix}-${name}`,
    office: MUNICIPAL_OFFICES[name],
    year: Number(election.date.slice(0, 4)),
    expect: [election],
    quote,
  }));
}
