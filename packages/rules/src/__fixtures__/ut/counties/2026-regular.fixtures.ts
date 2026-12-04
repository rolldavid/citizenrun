// The county offices' 2026 regular elections (primary June 23, general November 3), as the
// Lieutenant Governor's 2026 Candidate Manual publishes the declaration periods and the write-in
// deadline (PIPE-rules-fixtures). One case per county office type for each contest (R-016).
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
      id: `ut-2026-general-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-01-02',
          closesOn: '2026-06-15',
          closesTime: '17:00',
        } as const,
        { track: 'write_in', closesOn: '2026-08-28', closesTime: '17:00' } as const,
      ],
      quote:
        '4. Declare candidacy between January 2, 2026 and 5:00 p.m. on June 15, 2026 (pages 8-10). … The deadline to declare write-in candidacy is 5:00 p.m. on August 28, 2026.',
    })),
  ],
};
