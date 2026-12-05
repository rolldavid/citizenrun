// The 2026 general: June 15, 2026 was Utah's Juneteenth holiday (June 19 fell on a Friday), and
// the calendar's note to the deadline in the June 16 square reads "Deadline falls on a holiday so it
// is moved to the next business day. (20A-1-104)." Run by the state test with Utah's holidays.
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: '2026 Utah Election Calendar for Voters & Candidates',
    url: 'https://vote.utah.gov/wp-content/uploads/2026/01/2026-Utah-Election-Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '8c31f0cb2ce43e3e04332fab05c0c55de5f0e4ddb72d1b9caeacae799d4bc60e',
  },
  contests: [],
  cases: [
    {
      id: 'ut-2026-general-stateBoardDistrict1-unaffiliated',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-06-16', closesTime: '17:00' }],
      quote: '16 Unaffiliated candidate declaration period ends at 5 PM MST**** 20A-9-502(5)(a)',
    },
  ],
};
