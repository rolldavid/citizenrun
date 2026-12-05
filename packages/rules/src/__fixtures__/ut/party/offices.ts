// The Utah party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A delegate to the county or state convention, selected at a party meeting, in Salt Lake County. */
export const CONVENTION_DELEGATE: FixtureOffice = {
  templateKey: 'convention-delegate',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ut_party_convention',
  trackSet: 'ut_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '49035',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** An officer of the county political party, selected under its bylaws, in Salt Lake County. */
export const COUNTY_PARTY_OFFICER: FixtureOffice = {
  ...CONVENTION_DELEGATE,
  templateKey: 'county-party-officer',
  officeTypeId: 'party-committee',
};
