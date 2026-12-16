import type { RulesFixture } from '../../../types.ts';
import { COMMISSIONERS, OFFICERS_2024, SOURCE_2024, cases } from './offices.ts';

// The August to November 2024 Election Dates: qualifying petitions by 18 July (the 110th day before
// the November 5 general), withdrawal by 22 July (the third day after is Sunday 21 July), and
// write-in declarations by 25 October.
const QUOTE_QUALIFYING =
  'Thursday, July 18, 2024 4:00 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November general election. Withdrawal deadline elapses at 4:00 p.m. on July 22.';
const QUOTE_WRITE_IN =
  "Friday, October 25, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.";
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const OFFICES = [...OFFICERS_2024, ...COMMISSIONERS];

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: [],
  cases: [
    ...cases(
      2024,
      GENERAL,
      OFFICES,
      'independent',
      {
        track: 'independent',
        closesOn: '2024-07-18',
        closesTime: '16:00',
        withdrawalDeadline: '2024-07-22',
      },
      QUOTE_QUALIFYING,
    ),
    ...cases(
      2024,
      GENERAL,
      OFFICES,
      'general-write-in',
      { track: 'write_in', closesOn: '2024-10-25', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
