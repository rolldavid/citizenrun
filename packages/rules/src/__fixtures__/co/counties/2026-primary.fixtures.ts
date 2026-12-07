// The county offices' June 30, 2026 primary, as the Secretary of State's 2026 Election Calendar
// publishes the major-party petition dates and the primary's write-in deadline
// (PIPE-rules-fixtures). The 75th day after Friday January 2, 2026 (Wednesday March 18) is later
// than the third Tuesday in March (March 17).
import type { RulesFixture } from '../../../types.ts';
import { SOS_CALENDAR_2026 } from './calendars.ts';
import { GILPIN_OFFICES } from './offices.ts';

const PRIMARY = { date: '2026-06-30', kind: 'primary', party: 'republican' } as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: SOS_CALENDAR_2026,
  contests: [],
  cases: [
    ...GILPIN_OFFICES.map((office) => ({
      id: `co-2026-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-02',
          closesOn: '2026-03-18',
          petitionOpens: '2026-01-02',
          petitionDue: '2026-03-18',
        } as const,
      ],
      quote:
        '2 -January (Friday) First day to circulate major party candidate petitions. (First business day in January) 1-4-801(5) | 18-March (Wednesday) Last day to file major party candidate petitions. (No later than the close of business on the third Tuesday in March or on the 75th day after the first business day in January, whichever is later.) 1-4-801(5)(a)',
    })),
    ...GILPIN_OFFICES.map((office) => ({
      id: `co-2026-primary-${office.templateKey}-write-in`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2026-04-24' } as const],
      quote:
        '24-April (Friday) Last day a write-in candidate may file an Affidavit of Intent for the June 30th Primary Election. (By the close of business on the 67th day before the Primary Election) 1-4-1102(1)',
    })),
  ],
};
