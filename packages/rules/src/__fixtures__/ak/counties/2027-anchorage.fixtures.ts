// The Municipality of Anchorage's April 6, 2027 regular election, as the Municipal Clerk's filing
// packet for mayor and its calendar of election dates publish it (PIPE-rules-fixtures). The packet
// is published; no date here is computed (D-380).
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_MAYOR } from './offices.ts';

const ELECTION =
  'April 6, 2027 (Tuesday) Regular Municipal Election Day: All Ballot Envelopes (including military and overseas envelopes) must be postmarked on or before Election Day';
const FILING =
  'January 15, 2027 (Friday) Filing for Office opens at 8:00 a.m. AMC 28.30.030C. (no earlier than 81 days before election) | January 29, 2027 (Friday) Filing for Office closes at 5:00 p.m. AMC 28.30.030C. (no later than 67 days before election) | February 2, 2027 (Tuesday) Last day for candidates to withdraw and not be published on the ballot AMC 28.30.030D.1. (no later than 63 days before election)';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'Municipality of Anchorage, Filing for Mayor 2027, with the Calendar of Election Dates',
    url: 'https://www.muni.org/Documents/Departments/Muncipal%20Clerk/Elections/Candidates/2027%20Candidate%20Filing/Declaration%20of%20Candidacy%20Packet-Mayor%202027.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'a109cd7dae67f97fb5a48dfa866c9c616a83bae8efe08dc14cc84368e8feac11',
  },
  contests: [
    {
      id: 'ak-2027-anchorage-mayor-contests',
      office: ANCHORAGE_MAYOR,
      year: 2027,
      expect: [{ date: '2027-04-06', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ak-2027-anchorage-mayor-declaration',
      office: ANCHORAGE_MAYOR,
      contest: { date: '2027-04-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2027-01-15',
          closesOn: '2027-01-29',
          closesTime: '17:00',
          withdrawalDeadline: '2027-02-02',
        },
      ],
      quote: FILING,
    },
  ],
};
