// The 2024 filing dates of a countywide office, as the State Election Commission's 2024 Election Calendar states them
// (PIPE-rules-fixtures).
// The judges of probate are not elected in 2024 (S.C. Code § 7-13-30): the calendar's dates for
// every countywide office are the track set's, and 30 March 2024 was a Saturday.
import type { RulesFixture } from '../../../types.ts';
import { FILING_OPENS, PROBATE } from './offices.ts';

const CLOSES = 'April 1 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission, 2024 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2024/11/2024-Election-Calendar-scVOTES-2024-11-15.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'ee0136d0e42fff988acbabaeaf9f8e670ffb04655319cc244384bf5c402895c2',
  },
  contests: [],
  cases: [
    {
      id: 'sc-2024-primary-probate',
      office: PROBATE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-03-16',
          closesOn: '2024-04-01',
          closesTime: '12:00',
        },
      ],
      quote: `${FILING_OPENS} … ${CLOSES}`,
    },
    {
      id: 'sc-2024-general-probate',
      office: PROBATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-07-15',
          closesTime: '12:00',
          petitionDue: '2024-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
