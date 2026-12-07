// Indiana Election Division: 2022 Indiana Election Calendar, Election Administrator’s Edition: the dates it publishes for this family's offices.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const DECL =
  "WEDNESDAY, JANUARY 5, 2022 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for nomination as a major party candidate to a local office (other than a judicial office) at the 2022 primary election. FRIDAY, FEBRUARY 4, 2022 CAN DEADLINE, by noon, for major party candidate for all local offices (except for judicial office) to file a declaration of candidacy with the county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for the 2022 primary election. FRIDAY, FEBRUARY 11, 2022 CAN DEADLINE, by noon, for an individual to withdraw a declaration of candidacy for the primary.";
const CONTESTS =
  "TUESDAY, MAY 3, 2022 PRIMARY ELECTION DAY TUESDAY, NOVEMBER 8, 2022 GENERAL ELECTION DAY (IC 3-10-2-1)";
const PETITION =
  "THURSDAY, JUNE 30, 2022 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or a minor party candidate (other than a Libertarian Party candidate) on the 2022 ballot for election to a local office (other than judicial office) with the appropriate county voter registration office for verification of the signatures on the petition. FRIDAY, JULY 15, 2022 CAN DEADLINE, by noon, for an independent or minor party candidate nominated by petition for a local office (other than judicial office) to file the petition of nomination following verification of petition signatures.";
const WRITEIN =
  "TUESDAY, JULY 5, 2022 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a local office (other than a candidate for judicial office or school board) elected in the general election with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration. The declaration must be accompanied by a Statement of Economic Interests. The name of a write-in candidate may not be placed on the general election ballot. (Transferred from Sunday, July 3; IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-9-5) FRIDAY, JULY 15, 2022 CAN DEADLINE, by noon, for a write-in candidate to file a notice of withdrawal in the same office where the declaration of intent to be a write-in candidate had previously been filed.";

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: "Indiana Election Division: 2022 Indiana Election Calendar, Election Administrator’s Edition",
    url: 'https://www.in.gov/sos/elections/files/2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
  },
  contests: [
    { id: 'in-2022-contests-township-trustee', office: O.townshipTrustee, year: 2022, expect: [{ date: '2022-05-03', kind: 'primary', party: 'democratic' }, { date: '2022-05-03', kind: 'primary', party: 'republican' }, { date: '2022-11-08', kind: 'general', party: null }], quote: CONTESTS },
    { id: 'in-2022-contests-township-board', office: O.townshipBoard, year: 2022, expect: [{ date: '2022-05-03', kind: 'primary', party: 'democratic' }, { date: '2022-05-03', kind: 'primary', party: 'republican' }, { date: '2022-11-08', kind: 'general', party: null }], quote: CONTESTS },
  ],
  cases: [
    { id: 'in-2022-party-primary-township-trustee', office: O.townshipTrustee, contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2022-01-05', closesOn: '2022-02-04', closesTime: '12:00', withdrawalDeadline: '2022-02-11' }], quote: DECL },
    { id: 'in-2022-independent-township-trustee', office: O.townshipTrustee, contest: { date: '2022-11-08', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2022-06-30', closesOn: '2022-07-15', closesTime: '12:00' }], quote: PETITION },
    { id: 'in-2022-write-in-township-trustee', office: O.townshipTrustee, contest: { date: '2022-11-08', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2022-07-05', closesTime: '12:00', withdrawalDeadline: '2022-07-15' }], quote: WRITEIN },
    { id: 'in-2022-party-primary-township-board', office: O.townshipBoard, contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' }, expect: [{ track: 'party_primary', opensOn: '2022-01-05', closesOn: '2022-02-04', closesTime: '12:00', withdrawalDeadline: '2022-02-11' }], quote: DECL },
    { id: 'in-2022-independent-township-board', office: O.townshipBoard, contest: { date: '2022-11-08', kind: 'general', party: null }, expect: [{ track: 'independent', petitionDue: '2022-06-30', closesOn: '2022-07-15', closesTime: '12:00' }], quote: PETITION },
    { id: 'in-2022-write-in-township-board', office: O.townshipBoard, contest: { date: '2022-11-08', kind: 'general', party: null }, expect: [{ track: 'write_in', closesOn: '2022-07-05', closesTime: '12:00', withdrawalDeadline: '2022-07-15' }], quote: WRITEIN },
  ],
};
