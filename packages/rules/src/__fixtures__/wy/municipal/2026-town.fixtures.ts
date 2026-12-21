// The May town elections of 2025-05-06 and 2026-05-05 (W.S. 22-23-202(a)(iii)) on the Secretary of
// State's 2025-2026 calendar.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './sources.ts';
import { townElection } from './town.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [
    townElection(
      2025,
      '2025-05-06',
      'Tue May 6, 2025 Town Elections; Bond Elections; Subsequent Director Elections; Special District Formation Elections W.S. 22-23-202(a)(iii)',
    ),
    townElection(
      2026,
      '2026-05-05',
      'Tue May 5, 2026 … Town Elections; Bond Elections; Subsequent Director Elections; Special District Formation Elections W.S. 22-23-202(a)(iii)',
    ),
  ],
  cases: [],
};
