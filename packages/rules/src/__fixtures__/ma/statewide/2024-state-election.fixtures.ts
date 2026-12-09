// The 2024-11-05 state election, as the Secretary of the Commonwealth's "How to Run for Office in
// 2024" page publishes the deadlines of non-party candidates (PIPE-rules-fixtures): district and
// county candidates on the same days as party candidates, April 30 and May 28; federal non-party
// candidates July 30 and August 27; "Deadlines are at 5 p.m. unless otherwise noted." One
// independent case per district and federal office on the 2024 ballot.
import type { RulesFixture } from '../../../types.ts';
import { PAGE_2024 } from './calendars.ts';
import { DISTRICT_OFFICES, FEDERAL_OFFICES, caseKey } from './offices.ts';

const DISTRICT =
  'Deadlines are at 5 p.m. unless otherwise noted. … District & County Candidates … Deadline to submit nomination papers to local election offices | Tuesday, April 30, 2024 … Deadline to submit nomination papers to Elections Division | Tuesday, May 28, 2024';

const FEDERAL =
  'Deadlines are at 5 p.m. unless otherwise noted. … Federal Non-Party Candidates … Deadline to submit nomination papers to local election offices | Tuesday, July 30, 2024 … Deadline to submit nomination papers to Elections Division | Tuesday, August 27, 2024';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MA',
  source: PAGE_2024,
  contests: [],
  cases: [
    ...DISTRICT_OFFICES.map((office) => ({
      id: `ma-2024-general-${caseKey(office)}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          petitionDue: '2024-04-30',
          closesOn: '2024-05-28',
          closesTime: '17:00',
        },
      ],
      quote: DISTRICT,
    })),
    ...FEDERAL_OFFICES.map((office) => ({
      id: `ma-2024-general-${caseKey(office)}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          petitionDue: '2024-07-30',
          closesOn: '2024-08-27',
          closesTime: '17:00',
        },
      ],
      quote: FEDERAL,
    })),
  ],
};
