// The Georgia party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's county executive committee (O.C.G.A. § 21-2-111(a)), in Fulton County. */
export const COUNTY_EXECUTIVE_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-executive-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'ga_party_county_executive',
  trackSet: 'ga_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '13121',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
