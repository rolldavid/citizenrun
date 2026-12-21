// The Secretary of State's 2026 Elections Calendar (v1.2): the annual town meeting of every town
// (17 V.S.A. § 2640(a)) and the petition deadline in Australian ballot towns (§ 2681(a)(1)(A)).
import type { RulesFixture } from '../../../types.ts';
import { townMeetingParts } from './offices.ts';

const parts = townMeetingParts(
  2026,
  { meeting: '2026-03-03', due: '2026-01-26' },
  {
    meeting:
      'March 3 (Tuesday) ANNUAL TOWN MEETING Voters – A meeting of the legal voters of each town shall be held annually on the first Tuesday in March unless the town charter changes the date, or the voters have voted to begin on one of the three days preceding the Tuesday.',
    petitions:
      'January 26 (Monday, 6th Monday before the election) Candidates – In Australian ballot towns, petition and consent of candidate forms for town offices must be filed with the municipal clerk no later than 5:00 p.m.',
  },
  true,
);

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title: 'Vermont Secretary of State, Elections Division: 2026 Elections Calendar',
    url: 'https://outside.vermont.gov/dept/sos/Elections_Division/town_clerks_local_elections/election_procedure/elections_calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: '7711628d297bc2a379be267507f9a5e4983cb93ee7d5291c4a360d507c059dce',
  },
  contests: parts.contests,
  cases: parts.cases,
};
