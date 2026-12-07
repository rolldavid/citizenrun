// Indiana Election Division: 2026 Indiana Election Calendar, Election Administrator’s Edition (revised March 2026): the dates it publishes for this family's offices.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const DECL =
  "WEDNESDAY, JANUARY 7, 2026 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for nomination as a major party candidate to a local office (other than a judicial office, which is filed with the Indiana Election Division – see above) at the 2026 primary election. FRIDAY, FEBRUARY 6, 2026 CAN DEADLINE, by noon, for a major party candidate for all local offices (except for judicial office) to file a declaration of candidacy with the county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for the 2026 primary election. FRIDAY, FEBRUARY 13, 2026 CAN DEADLINE, by noon, for an individual to withdraw a declaration of candidacy for the primary.";
const TOWNDECL =
  "WEDNESDAY, JANUARY 7, 2026 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for the nomination for a town office for a major party in a town with a population of less than 3,500 that has all or some of its offices on the ballot in 2026. FRIDAY, FEBRUARY 6, 2026 CAN DEADLINE, by noon, for a Democratic or Republican Party candidate to file a declaration of candidacy to be nominated in the primary with a county election board or the Lake, Porter, and Tippecanoe County boards of elections for a town office in those towns with a population of less than 3,500 that elect some or all town officials in 2026. FRIDAY, FEBRUARY 13, 2026 CAN DEADLINE, by noon, for an individual to withdraw a declaration of candidacy for the primary.";
const CONTESTS =
  "TUESDAY, MAY 5, 2026 PRIMARY ELECTION DAY GENERAL ELECTION DAY TUESDAY, NOVEMBER 3, 2026 (IC 3-10-2-1)";
const PETITION =
  "TUESDAY, JUNE 30, 2026 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or a minor party candidate (other than a Libertarian Party candidate) on the 2026 ballot for election to a local office (other than judicial office) with the appropriate county voter registration office for verification of the signatures on the petition. WEDNESDAY, JULY 15, 2026 CAN DEADLINE, by noon, for a candidate nominated at the primary election, a party convention, or by petition of nomination to withdraw from the general election ballot for any reason. WEDNESDAY, JULY 15, 2026 CAN DEADLINE, by noon, for an independent or minor party candidate nominated by petition for a local office (other than judicial office) to file the petition of nomination following verification of petition signatures.";
const WRITEIN =
  "MONDAY, JULY 6, 2026 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a local office (other than a candidate for judicial office or school board) elected in the general election with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration. The declaration must be accompanied by a Statement of Economic Interests. The name of a write-in candidate may not be placed on the general election ballot. (IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-9-5) (Transferred from Friday, July 3, 2026, because of a state observed holiday.) WEDNESDAY, JULY 15, 2026 CAN DEADLINE, by noon, for a write-in candidate to file a notice of withdrawal in the same office where the declaration of intent to be a write-in candidate had previously been filed.";

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: "Indiana Election Division: 2026 Indiana Election Calendar, Election Administrator’s Edition (revised March 2026)",
    url: 'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
  },
  contests: [
    { id: 'in-2026-contests-township-trustee', office: O.townshipTrustee, year: 2026, expect: [{ date: '2026-05-05', kind: 'primary', party: 'democratic' }, { date: '2026-05-05', kind: 'primary', party: 'republican' }, { date: '2026-11-03', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2026-contests-township-board', office: O.townshipBoard, year: 2026, expect: [{ date: '2026-05-05', kind: 'primary', party: 'democratic' }, { date: '2026-05-05', kind: 'primary', party: 'republican' }, { date: '2026-11-03', kind: 'general', party: null }], quote: CONTESTS },
  ],
  cases: [
    { id: 'in-2026-party-primary-township-trustee', office: O.townshipTrustee, contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: '12:00', withdrawalDeadline: '2026-02-13' }], quote: DECL },
    { id: 'in-2026-independent-township-trustee', office: O.townshipTrustee, contest: { date: '2026-11-03', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2026-06-30', closesOn: '2026-07-15', closesTime: '12:00', withdrawalDeadline: '2026-07-15' }], quote: PETITION },
    { id: 'in-2026-write-in-township-trustee', office: O.townshipTrustee, contest: { date: '2026-11-03', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2026-07-06', closesTime: '12:00', withdrawalDeadline: '2026-07-15' }], quote: WRITEIN },
    { id: 'in-2026-party-primary-township-board', office: O.townshipBoard, contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: '12:00', withdrawalDeadline: '2026-02-13' }], quote: DECL },
    { id: 'in-2026-independent-township-board', office: O.townshipBoard, contest: { date: '2026-11-03', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2026-06-30', closesOn: '2026-07-15', closesTime: '12:00', withdrawalDeadline: '2026-07-15' }], quote: PETITION },
    { id: 'in-2026-write-in-township-board', office: O.townshipBoard, contest: { date: '2026-11-03', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2026-07-06', closesTime: '12:00', withdrawalDeadline: '2026-07-15' }], quote: WRITEIN },
    { id: 'in-2026-party-primary-town-council-small', office: O.townCouncilSmall, contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: '12:00', withdrawalDeadline: '2026-02-13' }], quote: TOWNDECL },
    { id: 'in-2026-independent-town-council-small', office: O.townCouncilSmall, contest: { date: '2026-11-03', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2026-06-30', closesOn: '2026-07-15', closesTime: '12:00', withdrawalDeadline: '2026-07-15' }], quote: PETITION },
    { id: 'in-2026-write-in-town-council-small', office: O.townCouncilSmall, contest: { date: '2026-11-03', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2026-07-06', closesTime: '12:00', withdrawalDeadline: '2026-07-15' }], quote: WRITEIN },
  ],
};
