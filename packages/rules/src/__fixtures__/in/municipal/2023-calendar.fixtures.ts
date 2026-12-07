// Indiana Election Division: 2023 Indiana Election Calendar, Election Administrator’s Edition: the dates it publishes for this family's offices.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const DECL =
  "WEDNESDAY, JANUARY 4, 2023 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter or Tippecanoe County boards of elections and registration for nomination in the 2023 municipal primary for major party candidates for a city office or a town office in a town with a population of 3,500 or more. FRIDAY, FEBRUARY 3, 2023 CAN DEADLINE, by noon, for an individual to file a declaration of candidacy with a county election board or the Lake and Tippecanoe County boards of elections and registration for nomination to a city office or a town office in a town with a population of 3,500 or more FRIDAY, FEBRUARY 10, 2023 CAN DEADLINE, by noon, for an individual to withdraw a declaration of candidacy for the primary.";
const CONTESTS =
  "TUESDAY, MAY 2, 2023 PRIMARY ELECTION DAY TUESDAY, NOVEMBER 7, 2023 MUNICIPAL ELECTION DAY (IC 3-10-6-5)";
const SMALLCONTESTS =
  "TUESDAY, NOVEMBER 7, 2023 MUNICIPAL ELECTION DAY (IC 3-10-6-5)";
const PETITION =
  "FRIDAY, JUNE 30, 2023 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or a minor party candidate (other than a Libertarian Party candidate) on the 2023 ballot for election to a city or town office with the appropriate county voter registration office for verification of the signatures on the petition. MONDAY, JULY 17, 2023 CAN DEADLINE, by noon, for a candidate nominated at the primary election, a party convention, or by petition of nomination to file a notice of withdrawal with the same office where the candidate's declaration, certificate of nomination, or petition was previously filed. However, a candidate disqualified for some reason specified by law, such as moving outside of the election district, may be required to withdraw even after this deadline. (Transferred from Saturday, July 15, 2023; MONDAY, JULY 17, 2023 CAN DEADLINE, by noon, for an independent or minor party candidate nominated by petition for a city or town office to file the petition of nomination following verification of petition signatures.";
const WRITEIN =
  "MONDAY, JULY 3, 2023 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a municipal office with a county election board or the Lake and Tippecanoe County boards of elections and registration. MONDAY, JULY 17, 2023 CAN DEADLINE, by noon, for a write-in candidate to file a notice of withdrawal in the same office where the declaration of intent to be a write-in candidate had previously been filed. (Transferred from Saturday, July 15, 2023;";
const CONVENTION =
  "TUESDAY, AUGUST 1, 2023 CAN DEADLINE, by noon, for an individual to file a declaration of candidacy, or a notice of withdrawal of candidacy previously filed, with a circuit court clerk or the Lake, Porter, and Tippecanoe County boards of elections and registration to be the nominee of the Democratic, Libertarian, or Republican Party at a town convention for town office in a town with a population of less than 3,500 that elects some or all town offices in the 2023 municipal election.";

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: "Indiana Election Division: 2023 Indiana Election Calendar, Election Administrator’s Edition",
    url: 'https://www.in.gov/sos/elections/files/2023-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'aeac235c6f42393a2529652eedeaf38e536fdc314bf16647a5cc6a25e056655b',
  },
  contests: [
    { id: 'in-2023-contests-city-mayor', office: O.cityMayor, year: 2023, expect: [{ date: '2023-05-02', kind: 'primary', party: 'democratic' }, { date: '2023-05-02', kind: 'primary', party: 'republican' }, { date: '2023-11-07', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2023-contests-city-common-council', office: O.cityCommonCouncil, year: 2023, expect: [{ date: '2023-05-02', kind: 'primary', party: 'democratic' }, { date: '2023-05-02', kind: 'primary', party: 'republican' }, { date: '2023-11-07', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2023-contests-city-clerk', office: O.cityClerk, year: 2023, expect: [{ date: '2023-05-02', kind: 'primary', party: 'democratic' }, { date: '2023-05-02', kind: 'primary', party: 'republican' }, { date: '2023-11-07', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2023-contests-town-council-large', office: O.townCouncilLarge, year: 2023, expect: [{ date: '2023-05-02', kind: 'primary', party: 'democratic' }, { date: '2023-05-02', kind: 'primary', party: 'republican' }, { date: '2023-11-07', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2023-contests-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, year: 2023, expect: [{ date: '2023-05-02', kind: 'primary', party: 'democratic' }, { date: '2023-05-02', kind: 'primary', party: 'republican' }, { date: '2023-11-07', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2023-contests-town-council-small', office: O.townCouncilSmall, year: 2023, expect: [{ date: '2023-11-07', kind: 'general', party: null }], quote: SMALLCONTESTS },
  ],
  cases: [
    { id: 'in-2023-party-primary-city-mayor', office: O.cityMayor, contest: { date: '2023-05-02', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2023-01-04', closesOn: '2023-02-03', closesTime: '12:00', withdrawalDeadline: '2023-02-10' }], quote: DECL },
    { id: 'in-2023-independent-city-mayor', office: O.cityMayor, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2023-06-30', closesOn: '2023-07-17', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: PETITION },
    { id: 'in-2023-write-in-city-mayor', office: O.cityMayor, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2023-07-03', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: WRITEIN },
    { id: 'in-2023-party-primary-city-common-council', office: O.cityCommonCouncil, contest: { date: '2023-05-02', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2023-01-04', closesOn: '2023-02-03', closesTime: '12:00', withdrawalDeadline: '2023-02-10' }], quote: DECL },
    { id: 'in-2023-independent-city-common-council', office: O.cityCommonCouncil, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2023-06-30', closesOn: '2023-07-17', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: PETITION },
    { id: 'in-2023-write-in-city-common-council', office: O.cityCommonCouncil, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2023-07-03', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: WRITEIN },
    { id: 'in-2023-party-primary-city-clerk', office: O.cityClerk, contest: { date: '2023-05-02', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2023-01-04', closesOn: '2023-02-03', closesTime: '12:00', withdrawalDeadline: '2023-02-10' }], quote: DECL },
    { id: 'in-2023-independent-city-clerk', office: O.cityClerk, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2023-06-30', closesOn: '2023-07-17', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: PETITION },
    { id: 'in-2023-write-in-city-clerk', office: O.cityClerk, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2023-07-03', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: WRITEIN },
    { id: 'in-2023-party-primary-town-council-large', office: O.townCouncilLarge, contest: { date: '2023-05-02', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2023-01-04', closesOn: '2023-02-03', closesTime: '12:00', withdrawalDeadline: '2023-02-10' }], quote: DECL },
    { id: 'in-2023-independent-town-council-large', office: O.townCouncilLarge, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2023-06-30', closesOn: '2023-07-17', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: PETITION },
    { id: 'in-2023-write-in-town-council-large', office: O.townCouncilLarge, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2023-07-03', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: WRITEIN },
    { id: 'in-2023-party-primary-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, contest: { date: '2023-05-02', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2023-01-04', closesOn: '2023-02-03', closesTime: '12:00', withdrawalDeadline: '2023-02-10' }], quote: DECL },
    { id: 'in-2023-independent-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2023-06-30', closesOn: '2023-07-17', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: PETITION },
    { id: 'in-2023-write-in-town-clerk-treasurer-large', office: O.townClerkTreasurerLarge, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2023-07-03', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: WRITEIN },
    { id: 'in-2023-independent-town-council-small', office: O.townCouncilSmall, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2023-06-30', closesOn: '2023-07-17', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: PETITION },
    { id: 'in-2023-write-in-town-council-small', office: O.townCouncilSmall, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2023-07-03', closesTime: '12:00', withdrawalDeadline: '2023-07-17' }], quote: WRITEIN },
    { id: 'in-2023-convention-town-council-small', office: O.townCouncilSmall, contest: { date: '2023-11-07', kind: 'general', party: null }, expect: [{ track: 'party_primary', closesOn: '2023-08-01', closesTime: '12:00', withdrawalDeadline: '2023-08-01' }], quote: CONVENTION },
  ],
};
