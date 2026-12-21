// The May town elections of 2023-05-02 and 2024-05-07 (W.S. 22-23-202(a)(iii)) on the Secretary of
// State's calendar for 2023 and 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './sources.ts';
import { townElection } from './town.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: [
    townElection(
      2023,
      '2023-05-02',
      'Tue May 2, 2023 Town Elections; Bond Elections; Subsequent Director Elections; Special District Formation Elections W.S. 22-23-202(a)(iii)',
    ),
    townElection(
      2024,
      '2024-05-07',
      'Tue May 7, 2024 County Commissioners Divide County into Election Districts Board of County Commissioners, with advice of county Clerk, shall divide the county into not more than 30 election districts no later than its first meeting in May. W.S. 22-7-101; 18-3-502 Town Elections; Bond Elections; Subsequent Director Elections; Special District Formation Elections W.S. 22-23-202(a)(iii)',
    ),
  ],
  cases: [],
};
