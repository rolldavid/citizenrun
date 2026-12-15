import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2026, SUPREME, cases, contestsOf } from './offices.ts';

// The 2026 November general: the justices of the Supreme Court (nominated at the parties' fall
// conventions, with the incumbents' affidavits and the qualifying petitions of candidates without
// party affiliation) and the write-in declarations of every court (the second Friday before).
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: contestsOf(2026, SUPREME, [GENERAL], "August 4, 2026 – Primary November 3, 2026 – General Election"),
  cases: [
    ...cases(
      2026,
      GENERAL,
      SUPREME,
      'incumbent',
      { track: 'incumbent', closesOn: '2026-07-06' },
      "Monday, July 6, 2026 5 p.m. Deadline for incumbent Supreme Court Justices to file Affidavit of Identity and Affidavit of Candidacy forms for the November General Election.",
    ),
    ...cases(
      2026,
      GENERAL,
      SUPREME,
      'qualifying',
      { track: 'nonpartisan', closesOn: '2026-07-16', closesTime: '16:00', withdrawalDeadline: '2026-07-20' },
      "Thursday, July 16, 2026 4 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November General Election. Withdrawal deadline elapses at 4 p.m. on July 20.",
    ),
    ...cases(
      2026,
      GENERAL,
      [...SUPREME, ...PRIMARY_COURTS],
      'general-write-in',
      { track: 'write_in', closesOn: '2026-10-23', closesTime: '16:00' },
      "Friday, October 23, 2026 4 p.m. Write-in candidates' Declaration of Intent form due to respective filing official.",
    ),
  ],
};
