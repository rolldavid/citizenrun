// Greene County's key dates for 2026: the August 6, 2026 county general election. The February 19
// qualifying deadline applies to independent candidates for the offices on the May primary ballot.
// One independent case per county office type of the fragment (R-016).
import type { RulesFixture } from '../../../types.ts';
import { GREENE_2026 } from './calendars.ts';
import { GREENE_OFFICES } from './offices.ts';

const QUOTE =
  'Qualifying Deadline* Thursday, February 19, 2026, 12:00 Noon * This qualifying deadline applies to primary candidates, candidates nominated by caucus, and independent candidates for the offices on the May primary ballot. Withdrawal Deadline Thursday, February 26, 2026, 12:00 Noon';

export const fixture: RulesFixture = {
  state: 'TN',
  source: GREENE_2026,
  contests: [],
  cases: GREENE_OFFICES.map((office) => ({
    id: `tn-2026-august-${office.templateKey}-independent`,
    office,
    contest: { date: '2026-08-06', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent',
        closesOn: '2026-02-19',
        closesTime: '12:00',
        withdrawalDeadline: '2026-02-26',
      },
    ],
    quote: QUOTE,
  })),
};
