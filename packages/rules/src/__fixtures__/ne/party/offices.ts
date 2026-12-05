// The Nebraska party office the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A delegate to a party's county convention (Neb. Rev. Stat. 32-707), in Douglas County. */
export const COUNTY_CONVENTION_DELEGATE: FixtureOffice = {
  templateKey: 'county-convention-delegate',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ne_party_no_public_election',
  trackSet: 'ne_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '31055',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
