// The Wilmington offices the municipal family's fixtures run the rules on, with every OfficeRef key
// the part reads. Each partisan office type of the family has a case, so each has a party-primary
// and an unaffiliated filer (TEST-deadline-rules).
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(officeTypeId: string, templateKey: string, termYears: number | null): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'de_muni_wilmington',
    trackSet: 'de_muni_wilmington',
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const WILMINGTON_MAYOR = office('mayor', 'wilmington-mayor', 4);
export const WILMINGTON_COUNCIL = office('city-council', 'wilmington-council-at-large', 4);
export const WILMINGTON_TREASURER = office('city-officer', 'wilmington-treasurer', null);

/** One office of each partisan type of the family. */
export const WILMINGTON_OFFICES: readonly FixtureOffice[] = [
  WILMINGTON_MAYOR,
  WILMINGTON_COUNCIL,
  WILMINGTON_TREASURER,
];

/** A fixture case id part for an office: its template key. */
export const caseKey = (o: FixtureOffice): string => o.templateKey;
