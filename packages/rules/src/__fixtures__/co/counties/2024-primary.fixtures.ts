// The county offices' June 25, 2024 primary, as the Boulder County Clerk & Recorder's May 2024
// candidate guide publishes the major-party petition dates and the primary's write-in deadline
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { BOULDER_GUIDE_2024 } from './calendars.ts';
import { GILPIN_CLERK, GILPIN_OFFICES } from './offices.ts';

const PRIMARY = { date: '2024-06-25', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: BOULDER_GUIDE_2024,
  contests: [],
  cases: [
    ...GILPIN_OFFICES.map((office) => ({
      id: `co-2024-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-16',
          closesOn: '2024-03-19',
          petitionOpens: '2024-01-16',
          petitionDue: '2024-03-19',
        } as const,
      ],
      quote:
        'First day to circulate a major party candidate petition | January 16 | Last day to file major party candidate petition no later than the close of business | March 19',
    })),
    {
      id: 'co-2024-primary-county-clerk-and-recorder-write-in',
      office: GILPIN_CLERK,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2024-04-19' }],
      quote:
        'Last day to file an affidavit of intent as a write-in candidate for the June 25th Primary Election by close of business | April 19',
    },
  ],
};
