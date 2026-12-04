// The 2026 elections of the judges: Goodhue County's notice of filing for the 2026 state general election, with the filing period and the last day to withdraw (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUSTICE, COURT_OF_APPEALS_JUDGE, FIRST_DISTRICT_JUDGE } from './offices.ts';

const FILING =
  'Associate Justice of the Supreme Court, Judge of the Minnesota Court of Appeals, and Judge of the District Court begins at 8:00 a.m., Tuesday, May 19, 2026, and ends at 5:00 p.m., Tuesday, June 2, 2026.  Last day to withdraw is Thursday, June 4, 2026, 5:00 p.m.';
const PRIMARY = { date: '2026-08-11', kind: 'primary', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    opensOn: '2026-05-19',
    closesOn: '2026-06-02',
    closesTime: '17:00',
    withdrawalDeadline: '2026-06-04',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'Goodhue County: Notice of filing for the 2026 state general election',
    url: 'https://goodhuecountymn.gov/files/public_notices/notice_of_filing_for_the_2026_state_general_election_20260430.pdf',
    retrievedOn: '2026-12-04',
    sha256: '040728c264b0b1db4fe918d37d7cad1c1eb6d6bed7b21d055aa84d3f43f87b1f',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2026-primary-supreme',
      office: ASSOCIATE_JUSTICE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${FILING} … 2 Associate Justice - Supreme Court Seats 1, & 4`,
    },
    {
      id: 'mn-2026-primary-appeals',
      office: COURT_OF_APPEALS_JUDGE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${FILING} … 5 Judge - Court of Appeals Seats 1, 7, 13, 15 & 18`,
    },
    {
      id: 'mn-2026-primary-first-district',
      office: FIRST_DISTRICT_JUDGE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${FILING} … 14 Judge - First District Court Seats 1, 2, 3, 4, 6, 7, 9, 12, 15, 16, 18, 27, 34 & 36`,
    },
  ],
};
