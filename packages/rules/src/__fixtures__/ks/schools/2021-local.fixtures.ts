// The 2021 school and community college elections in Johnson County, from the Johnson County
// Election Office's calendar (a Wayback Machine copy of its own page, capture 20210507184635,
// D-955: the page now carries the current year's dates). Johnson County is the home county of its
// unified school districts and the main-campus county of Johnson County Community College.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER, COLLEGE_TRUSTEE } from './offices.ts';

const ELECTIONS =
  'August 3, 2021 Primary Election … Primary Election (Polls open 7 a.m. to 7 p.m.) | Tuesday, 3. August 2021 | November 2, 2021 General Election';
const FILING = 'Filing and Withdrawal Deadline (12 Noon) | Tuesday, 1. June 2021';
const PRIMARY = { date: '2021-08-03', kind: 'primary', party: null } as const;
const EXPECT = [
  { date: '2021-08-03', kind: 'primary', party: null },
  { date: '2021-11-02', kind: 'general', party: null },
] as const;
const TRACK = {
  track: 'nonpartisan',
  closesOn: '2021-06-01',
  closesTime: '12:00',
  withdrawalDeadline: '2021-06-01',
} as const;

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Johnson County Election Office: Calendar, 2021 (web.archive.org capture 20210507184635)',
    url: 'https://www.jocoelection.org/calendar',
    retrievedOn: '2026-12-14',
    sha256: '9d797f7c08599eb9770569d36f3bcb68300a1143600678a9014ca5c29f7e68ea',
  },
  contests: [
    {
      id: 'ks-2021-board-contests',
      office: BOARD_MEMBER,
      year: 2021,
      expect: EXPECT,
      quote: ELECTIONS,
    },
    {
      id: 'ks-2021-college-contests',
      office: COLLEGE_TRUSTEE,
      year: 2021,
      expect: EXPECT,
      quote: ELECTIONS,
    },
  ],
  cases: [
    { id: 'ks-2021-board', office: BOARD_MEMBER, contest: PRIMARY, expect: [TRACK], quote: FILING },
    {
      id: 'ks-2021-college',
      office: COLLEGE_TRUSTEE,
      contest: PRIMARY,
      expect: [TRACK],
      quote: FILING,
    },
  ],
};
