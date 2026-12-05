// The 2026 regular elections of a local board of education, from the Lieutenant Governor's 2026
// calendar: the declaration period in the January 2 and January 8 squares, whose note names local
// board of education candidates; the write-in deadline in the August 28 square; the regular primary
// on June 23 and the regular general on November 3.
import type { RulesFixture } from '../../../types.ts';
import { LOCAL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: '2026 Utah Election Calendar for Voters & Candidates',
    url: 'https://vote.utah.gov/wp-content/uploads/2026/01/2026-Utah-Election-Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '8c31f0cb2ce43e3e04332fab05c0c55de5f0e4ddb72d1b9caeacae799d4bc60e',
  },
  contests: [
    {
      id: 'ut-2026-calendar-localBoard-contests',
      office: LOCAL_BOARD,
      year: 2026,
      expect: [
        { date: '2026-06-23', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: '23 REGULAR PRIMARY ELECTION … 3 REGULAR GENERAL ELECTION',
    },
  ],
  cases: [
    {
      id: 'ut-2026-calendar-localBoard-declaration',
      office: LOCAL_BOARD,
      contest: { date: '2026-06-23', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-02',
          closesOn: '2026-01-08',
          closesTime: '17:00',
        },
      ],
      quote:
        '2 Candidate declaration period begins* … 8 Candidate declaration period ends at 5 PM MST* … *Candidate declaration period for partisan candidates, local board of education candidates, and local district board candidates. 20A-9-201.5(2)',
    },
    {
      id: 'ut-2026-calendar-localBoard-write-in',
      office: LOCAL_BOARD,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-08-28', closesTime: '17:00' }],
      quote:
        '28 Last day for a write-in candidate to declare candidacy with the election officer by 5 PM MST … Last day for a write-in candidate to declare candidacy. 20A-9-601(1)(a)',
    },
  ],
};
