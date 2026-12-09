// The July 21, 2026 primary (16-201 as Laws 2026, ch. 1 amended it) and November 3, 2026 general
// elections, as Greenlee County's 2026 Election Dates publish the nomination period and the write-in
// periods (PIPE-rules-fixtures). February 21, 2026, the 150th day before the primary, and June 6,
// 2026, the 150th day before the general election, were Saturdays; each period opened on the
// Monday after. The write-in deadlines are the sixtieth day before each election (16-312(B)).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2026 } from './calendars.ts';
import { MARICOPA_CLERK } from './offices.ts';

const PRIMARY = { date: '2026-07-21', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers February 23, 2026 – March 23, 2026';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2026,
  contests: [],
  cases: [
    {
      id: 'az-2026-primary-clerk-of-superior-court',
      office: MARICOPA_CLERK,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-general-clerk-of-superior-court-independent',
      office: MARICOPA_CLERK,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-primary-clerk-of-superior-court-write-in',
      office: MARICOPA_CLERK,
      contest: PRIMARY,
      expect: [{ track: 'write_in', opensOn: '2026-02-23', closesOn: '2026-05-22' }],
      quote: 'Nomination Papers for Write-In Candidates February 23, 2026 – May 22, 2026',
    },
    {
      id: 'az-2026-general-clerk-of-superior-court-write-in',
      office: MARICOPA_CLERK,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2026-06-08', closesOn: '2026-09-04' }],
      quote: 'Nomination Papers for Write-In Candidates June 8, 2026 - September 4, 2026',
    },
  ],
};
