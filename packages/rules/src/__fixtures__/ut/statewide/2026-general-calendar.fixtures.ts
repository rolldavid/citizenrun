import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_A } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
// 15 June 2026 was the Juneteenth holiday (June 19 fell on a Friday; Utah Code 63G-1-301(2)(c));
// the calendar's note to the day reads "Deadline falls on a holiday so it is moved to the next
// business day. (20A-1-104)."
const UNAFFILIATED =
  '16 Unaffiliated candidate declaration period ends at 5 PM MST**** 20A-9-502(5)(a)';

const OFFICES = [
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_A],
] as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: '2026 Utah Election Calendar for Voters & Candidates',
    url: 'https://vote.utah.gov/wp-content/uploads/2026/01/2026-Utah-Election-Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '8c31f0cb2ce43e3e04332fab05c0c55de5f0e4ddb72d1b9caeacae799d4bc60e',
  },
  contests: [],
  cases: OFFICES.map(
    ([name, office]) =>
      ({
        id: `ut-2026-general-${name}-unaffiliated`,
        office,
        contest: GENERAL,
        expect: [{ track: 'independent', closesOn: '2026-06-16', closesTime: '17:00' }],
        quote: UNAFFILIATED,
      }) as const,
  ),
};
