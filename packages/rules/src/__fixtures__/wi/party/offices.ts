// The Wisconsin party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's committeeman or committeewoman (Wis. Stat. 8.17(1)(b)), in Milwaukee County. */
export const COMMITTEEMAN_COMMITTEEWOMAN: FixtureOffice = {
  templateKey: 'committeeman-committeewoman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'wi_party_meeting',
  trackSet: 'wi_party_meeting',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '55079',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** An officer of a party's county committee (Wis. Stat. 8.17(5)(b)), in Dane County. */
export const COUNTY_COMMITTEE_OFFICER: FixtureOffice = {
  templateKey: 'county-committee-officer',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'wi_party_meeting',
  trackSet: 'wi_party_meeting',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '55025',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
