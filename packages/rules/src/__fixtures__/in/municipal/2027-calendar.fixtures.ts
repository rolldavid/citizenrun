// Indiana Election Division: 2027 Indiana Election Calendar (brochure, revised November 2026): the dates it publishes for this family's offices.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const DECL =
  "Wednesday, January 6, 2027 First day a declaration of candidacy may be filed by a Democratic or Republican candidate to seek their party’s nomination at the municipal primary election. Friday, February 5, 2027 DEADLINE, by noon, for a Democratic or Republican Party candidate to file a declaration of candidacy for the primary election. Friday, February 12, 2027 DEADLINE, by noon, to file a withdrawal of candidacy for any reason for the municipal primary election.";
const CONTESTS =
  "Tuesday, May 4, 2027 PRIMARY ELECTION DAY Tuesday, November 2, 2027 MUNICIPAL ELECTION DAY";
const SMALLCONTESTS =
  "Tuesday, November 2, 2027 MUNICIPAL ELECTION DAY";
const PETITION =
  "Wednesday, June 30, 2027 DEADLINE, by noon, for an independent or minor party candidate to file a petition of nomination with a county voter registration office for verification of petition signatures. Thursday, July 15, 2027 DEADLINE, by noon, for any candidate to voluntarily withdraw for any reason from the municipal election ballot. DEADLINE, by noon, for independent or minor party candidates to file consent of candidate and petition of nomination after county verification of petition signatures (See related entry for June 30, 2027).";
const WRITEIN =
  "Tuesday, July 6, 2027 DEADLINE, by noon, to file a declaration of intent to be a write-in candidate at the municipal election. Thursday, July 15, 2027 DEADLINE, by noon, for any candidate to voluntarily withdraw for any reason from the municipal election ballot.";
const CONVENTION =
  "Monday, August 2, 2027 DEADLINE, by noon, to file a declaration or withdraw a declaration of candidacy for nomination by a town party convention in a town having a population of less than 3,500.";

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: "Indiana Election Division: 2027 Indiana Election Calendar (brochure, revised November 2026)",
    url: 'https://www.in.gov/sos/elections/files/2027%20Calendar%20Brochure%20(Revised%2011.26).pdf',
    retrievedOn: '2026-12-07',
    sha256: '76c084a60cf2d73dce72fad51da7efa9ba9941da7551fb91d45b8ad899d8d815',
  },
  contests: [
    { id: 'in-2027-contests-city-mayor', office: O.cityMayor, year: 2027, expect: [{ date: '2027-05-04', kind: 'primary', party: 'democratic' }, { date: '2027-05-04', kind: 'primary', party: 'republican' }, { date: '2027-11-02', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2027-contests-city-common-council', office: O.cityCommonCouncil, year: 2027, expect: [{ date: '2027-05-04', kind: 'primary', party: 'democratic' }, { date: '2027-05-04', kind: 'primary', party: 'republican' }, { date: '2027-11-02', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2027-contests-city-clerk', office: O.cityClerk, year: 2027, expect: [{ date: '2027-05-04', kind: 'primary', party: 'democratic' }, { date: '2027-05-04', kind: 'primary', party: 'republican' }, { date: '2027-11-02', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2027-contests-town-council-large', office: O.townCouncilLarge, year: 2027, expect: [{ date: '2027-05-04', kind: 'primary', party: 'democratic' }, { date: '2027-05-04', kind: 'primary', party: 'republican' }, { date: '2027-11-02', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2027-contests-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, year: 2027, expect: [{ date: '2027-05-04', kind: 'primary', party: 'democratic' }, { date: '2027-05-04', kind: 'primary', party: 'republican' }, { date: '2027-11-02', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2027-contests-town-council-small', office: O.townCouncilSmall, year: 2027, expect: [{ date: '2027-11-02', kind: 'general', party: null }], quote: SMALLCONTESTS },
  ],
  cases: [
    { id: 'in-2027-party-primary-city-mayor', office: O.cityMayor, contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2027-01-06', closesOn: '2027-02-05', closesTime: '12:00', withdrawalDeadline: '2027-02-12' }], quote: DECL },
    { id: 'in-2027-independent-city-mayor', office: O.cityMayor, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2027-06-30', closesOn: '2027-07-15', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: PETITION },
    { id: 'in-2027-write-in-city-mayor', office: O.cityMayor, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2027-07-06', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: WRITEIN },
    { id: 'in-2027-party-primary-city-common-council', office: O.cityCommonCouncil, contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2027-01-06', closesOn: '2027-02-05', closesTime: '12:00', withdrawalDeadline: '2027-02-12' }], quote: DECL },
    { id: 'in-2027-independent-city-common-council', office: O.cityCommonCouncil, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2027-06-30', closesOn: '2027-07-15', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: PETITION },
    { id: 'in-2027-write-in-city-common-council', office: O.cityCommonCouncil, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2027-07-06', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: WRITEIN },
    { id: 'in-2027-party-primary-city-clerk', office: O.cityClerk, contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2027-01-06', closesOn: '2027-02-05', closesTime: '12:00', withdrawalDeadline: '2027-02-12' }], quote: DECL },
    { id: 'in-2027-independent-city-clerk', office: O.cityClerk, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2027-06-30', closesOn: '2027-07-15', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: PETITION },
    { id: 'in-2027-write-in-city-clerk', office: O.cityClerk, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2027-07-06', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: WRITEIN },
    { id: 'in-2027-party-primary-town-council-large', office: O.townCouncilLarge, contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2027-01-06', closesOn: '2027-02-05', closesTime: '12:00', withdrawalDeadline: '2027-02-12' }], quote: DECL },
    { id: 'in-2027-independent-town-council-large', office: O.townCouncilLarge, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2027-06-30', closesOn: '2027-07-15', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: PETITION },
    { id: 'in-2027-write-in-town-council-large', office: O.townCouncilLarge, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2027-07-06', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: WRITEIN },
    { id: 'in-2027-party-primary-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2027-01-06', closesOn: '2027-02-05', closesTime: '12:00', withdrawalDeadline: '2027-02-12' }], quote: DECL },
    { id: 'in-2027-independent-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2027-06-30', closesOn: '2027-07-15', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: PETITION },
    { id: 'in-2027-write-in-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2027-07-06', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: WRITEIN },
    { id: 'in-2027-independent-town-council-small', office: O.townCouncilSmall, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2027-06-30', closesOn: '2027-07-15', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: PETITION },
    { id: 'in-2027-write-in-town-council-small', office: O.townCouncilSmall, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2027-07-06', closesTime: '12:00', withdrawalDeadline: '2027-07-15' }], quote: WRITEIN },
    { id: 'in-2027-convention-town-council-small', office: O.townCouncilSmall, contest: { date: '2027-11-02', kind: 'general', party: null }, expect: [{ track: 'party_primary', closesOn: '2027-08-02', closesTime: '12:00', withdrawalDeadline: '2027-08-02' }], quote: CONVENTION },
  ],
};
