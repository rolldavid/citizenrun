import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2024, SUPREME, cases, contestsOf } from './offices.ts';

// The 2024 November general: the justices of the Supreme Court (nominated at the parties' fall
// conventions, with the incumbents' affidavits and the qualifying petitions of candidates without
// party affiliation) and the write-in declarations of every court (the second Friday before).
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: contestsOf(2024, SUPREME, [GENERAL], "August 6, 2024 Primary November 5, 2024 General"),
  cases: [
    ...cases(
      2024,
      GENERAL,
      SUPREME,
      'qualifying',
      { track: 'nonpartisan', closesOn: '2024-07-18', closesTime: '16:00', withdrawalDeadline: '2024-07-22' },
      "Thursday, July 18, 2024 4:00 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November general election. Withdrawal deadline elapses at 4:00 p.m. on July 22.",
    ),
    ...cases(
      2024,
      GENERAL,
      [...SUPREME, ...PRIMARY_COURTS],
      'general-write-in',
      { track: 'write_in', closesOn: '2024-10-25', closesTime: '16:00' },
      "Friday, October 25, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.",
    ),
  ],
};
