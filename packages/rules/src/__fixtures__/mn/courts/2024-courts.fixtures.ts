// The 2024 elections of the judges: Goodhue County's notice of filing for the 2024 state general election, with the filing period and the last day to withdraw (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUSTICE, COURT_OF_APPEALS_JUDGE, FIRST_DISTRICT_JUDGE } from './offices.ts';

const FILING =
  'Chief Justice of the Minnesota Supreme Court, Associate Justice of the Minnesota Supreme Court, Judge of the Minnesota Court of Appeals, and Judge of the District Court begins at 8:00 a.m., Tuesday, May 21, 2024, and ends at 5:00 p.m., Tuesday, June 4, 2024. The last day to withdraw is June 6, 2024, 5:00 p.m.';
const PRIMARY = { date: '2024-08-13', kind: 'primary', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    opensOn: '2024-05-21',
    closesOn: '2024-06-04',
    closesTime: '17:00',
    withdrawalDeadline: '2024-06-06',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'Goodhue County: Notice of filing for the 2024 state general election',
    url: 'https://goodhuecountymn.gov/files/public_notices/notice_of_filing_2024_2024-04-23.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7d9af256da6f232666c34f8d0cc66671d2ff5de5902fe28d8abc6501f9aebf07',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2024-primary-supreme',
      office: ASSOCIATE_JUSTICE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${FILING} … 2 Supreme Court Associate Justice Seats 5 & 6`,
    },
    {
      id: 'mn-2024-primary-appeals',
      office: COURT_OF_APPEALS_JUDGE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${FILING} … 7 Court of Appeals Seats 2, 3, 4, 6, 8, 12, 14`,
    },
    {
      id: 'mn-2024-primary-first-district',
      office: FIRST_DISTRICT_JUDGE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${FILING} … 12 First District Court Seats 6, 10, 14, 20, 24, 26, 29, 30, 31, 32, 33, 35`,
    },
  ],
};
