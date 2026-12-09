// The August 2, 2022 primary and November 8, 2022 general elections, as Greenlee County's 2022
// Election Dates publish the nomination period and the write-in deadlines (PIPE-rules-fixtures).
// March 5, 2022, the 150th day before the primary, was a Saturday; the period opened on Monday the
// 7th. The write-in deadlines are the fortieth day before each election (16-312(B) before Laws
// 2025, ch. 18).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2022 } from './calendars.ts';
import { MARICOPA_CLERK } from './offices.ts';

const PRIMARY = { date: '2022-08-02', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2022,
  contests: [],
  cases: [
    {
      id: 'az-2022-primary-clerk-of-superior-court',
      office: MARICOPA_CLERK,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    },
    {
      id: 'az-2022-general-clerk-of-superior-court-independent',
      office: MARICOPA_CLERK,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    },
    {
      id: 'az-2022-primary-clerk-of-superior-court-write-in',
      office: MARICOPA_CLERK,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-06-23' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates June 23, 2022',
    },
    {
      id: 'az-2022-general-clerk-of-superior-court-write-in',
      office: MARICOPA_CLERK,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-09-29' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates September 29, 2022',
    },
  ],
};
