// Statute cases (D-967, D-969) for the State Board of Education's independent candidates in 2024 and
// 2026, worked by hand from K.S.A. 25-1903(b) and 25-203; no calendar in reach publishes either
// date. The primary is the first Tuesday of August: August 6, 2024 (August 1 was a Thursday) and
// August 4, 2026 (August 1 is a Saturday); the Monday preceding it is August 5, 2024 and August 3,
// 2026. The general elections are November 5, 2024 and November 3, 2026.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1, STATE_BOARD_DISTRICT_2 } from './offices.ts';

const INDEPENDENT =
  'Any such petition or declaration of intention filed by an independent candidate for the office of state board member shall be filed no later than 12:00 p.m. on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203';

const cases: readonly StatuteCase[] = [
  {
    id: 'ks-2024-state-board-independent-statute',
    office: STATE_BOARD_DISTRICT_2,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2024-08-05', closesTime: '12:00' }],
    quote: INDEPENDENT,
    statute_case: true,
  },
  {
    id: 'ks-2026-state-board-independent-statute',
    office: STATE_BOARD_DISTRICT_1,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2026-08-03', closesTime: '12:00' }],
    quote: INDEPENDENT,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title:
      'K.S.A. 25-1903, Candidates; petition; declaration of intention (Kansas Office of Revisor of Statutes)',
    url: 'https://www.ksrevisor.gov/statutes/chapters/ch25/025_019_0003.html',
    retrievedOn: '2026-12-14',
    sha256: '5a8226aeeb7ed9b445a6c397784f009dfa54656477541ebf86a3b837d9c2de91',
  },
  contests: [],
  cases,
};
