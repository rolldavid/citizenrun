// The county superintendent of schools' November 3, 2026 general election, as the Secretary of
// State's 2026 calendar publishes the independent candidates' deadlines, on Beaverhead County's
// election pages (PIPE-rules-fixtures). The petitions' week-before day, Monday May 25, was Memorial
// Day, so the calendar gives Tuesday May 26 ("*Indicates postponement per 1-1-307 MCA").
import type { RulesFixture } from '../../../types.ts';
import { COUNTY_SUPERINTENDENT } from './offices.ts';

const QUOTE =
  '*Indicates postponement per 1-1-307 MCA/ARM/LEGISLATION … Tuesday, May 26* Deadline for independent and minor party candidates to submit signed petitions to county election administrators. One week before the deadline for filing 13-10-503(1). … Monday, June 1 (cont.) Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators. Before the scheduled primary 13-10-503';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'Montana Secretary of State, 2026 Primary and General Election Calendar (updated October 2025), as published by Beaverhead County',
    url: 'https://beaverheadcountymt.gov/wp-content/uploads/2026/02/2026FederalElectionCalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b56fc20893431c027a9f8a4a295a8281db021020f43816ed8d4d6d36f6aa0a7b',
  },
  contests: [],
  cases: [
    {
      id: 'mt-2026-general-county-superintendent-independent',
      office: COUNTY_SUPERINTENDENT,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-06-01', petitionDue: '2026-05-26' }],
      quote: QUOTE,
    },
  ],
};
