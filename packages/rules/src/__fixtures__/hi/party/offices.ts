// The Hawaii party office the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** An officer of a party's county committee (HRS §§ 11-61(a), 11-64), in Honolulu County. */
export const COUNTY_COMMITTEE_OFFICER: FixtureOffice = {
  templateKey: 'county-committee-officer',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'hi_party_meeting',
  trackSet: 'hi_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '15003',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
