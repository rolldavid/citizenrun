import type { RulesFixture } from '../../../types.ts';
import { COMMISSIONERS, OFFICERS_2024, SOURCE_2024, cases, contestsOf, cycle } from './offices.ts';

// The August to November 2024 Election Dates: the August 6 primary, the petitions of 23 April (the
// fifteenth Tuesday before it) and the write-in declarations of 26 July (the second Friday before).
// The county officers, the Oakland County executive and every board of commissioners were elected
// in 2024. No section read sets a commissioner's withdrawal day, so its case states none.
const QUOTE_DATES = 'August 6, 2024 Primary November 5, 2024 General';
const QUOTE_PETITIONS =
  'Tuesday, April 23, 2024 4:00 p.m. Nominating petitions and Affidavits of Identity for partisan and nonpartisan candidates due. Withdrawal deadline elapses at 4:00 p.m. on April 26.';
const QUOTE_WRITE_IN =
  "Friday, July 26, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.";
const PRIMARY = { date: '2024-08-06', kind: 'primary', party: 'republican' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: contestsOf(
    2024,
    [...OFFICERS_2024, ...COMMISSIONERS],
    cycle('2024-08-06', '2024-11-05'),
    QUOTE_DATES,
  ),
  cases: [
    ...cases(
      2024,
      PRIMARY,
      OFFICERS_2024,
      'party-primary',
      {
        track: 'party_primary',
        closesOn: '2024-04-23',
        closesTime: '16:00',
        withdrawalDeadline: '2024-04-26',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2024,
      PRIMARY,
      COMMISSIONERS,
      'party-primary',
      { track: 'party_primary', closesOn: '2024-04-23', closesTime: '16:00' },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2024,
      PRIMARY,
      [...OFFICERS_2024, ...COMMISSIONERS],
      'primary-write-in',
      { track: 'write_in', closesOn: '2024-07-26', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
