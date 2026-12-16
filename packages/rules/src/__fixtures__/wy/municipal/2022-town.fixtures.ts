// The May town election of 2022-05-03 (W.S. 22-23-202(a)(iii)) on the Secretary of State's
// 2022 – 2023 calendar.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './sources.ts';
import { townElection } from './town.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: [
    townElection(
      2022,
      '2022-05-03',
      'Tue May 3, 2022 … Town Elections; Bond Elections; Subsequent Director Elections; Special District Formation Elections W.S. 22-23-202(a)(iii)',
    ),
  ],
  cases: [],
};
