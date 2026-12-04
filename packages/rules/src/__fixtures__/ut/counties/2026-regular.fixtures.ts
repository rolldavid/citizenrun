// The county offices' 2026 regular elections (primary June 23, general November 3), as the
// Lieutenant Governor's 2026 Candidate Manual publishes the declaration period and the write-in
// deadline (PIPE-rules-fixtures). One case per county office type for each contest. The
// unaffiliated candidates' deadline is the 2026 calendar's (2026-general-calendar.fixtures.ts).
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2026 } from './calendars.ts';
import { PIUTE_OFFICES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: MANUAL_2026,
  contests: [],
  cases: [
    ...PIUTE_OFFICES.map((office) => ({
      id: `ut-2026-primary-${office.templateKey}`,
      office,
      contest: { date: '2026-06-23', kind: 'primary', party: 'republican' } as const,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-02',
          closesOn: '2026-01-08',
          closesTime: '17:00',
        } as const,
      ],
      quote:
        'Most candidates must declare candidacy between 8:00 a.m. on Friday, January 2, 2026 and 5:00 p.m. on Thursday, January 8, 2026.',
    })),
    ...PIUTE_OFFICES.map((office) => ({
      // August 30, 2026, the 65th day before the general election, is a Sunday.
      id: `ut-2026-general-${office.templateKey}-write-in`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
      expect: [{ track: 'write_in', closesOn: '2026-08-28', closesTime: '17:00' } as const],
      quote: 'The deadline to declare write-in candidacy is 5:00 p.m. on August 28, 2026.',
    })),
  ],
};
