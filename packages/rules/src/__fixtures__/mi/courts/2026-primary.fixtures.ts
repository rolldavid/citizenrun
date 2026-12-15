import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2026, cases, contestsOf, cycle } from './offices.ts';

// The 2026 August nonpartisan primary of the Court of Appeals, circuit, probate and district courts:
// the incumbents' affidavits of candidacy (the 134th day before), the nominating petitions (the
// fifteenth Tuesday before) and the write-in declarations (the second Friday before).
const PRIMARY = { date: '2026-08-04', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: contestsOf(2026, PRIMARY_COURTS, cycle('2026-08-04', '2026-11-03'), "August 4, 2026 – Primary November 3, 2026 – General Election"),
  cases: [
    ...cases(
      2026,
      PRIMARY,
      PRIMARY_COURTS,
      'incumbent',
      { track: 'incumbent', closesOn: '2026-03-23', withdrawalDeadline: '2026-03-26' },
      "Monday, March 23, 2026 Deadline for incumbent Appeals Court, Circuit Court, District Court and Probate Court judges to file Affidavit of Candidacy and Affidavit of Identity for the August Primary. Withdrawal deadline elapses at 5 p.m. on March 26.",
    ),
    ...cases(
      2026,
      PRIMARY,
      PRIMARY_COURTS,
      'petition',
      {
        track: 'nonpartisan',
        closesOn: '2026-04-21',
        closesTime: '16:00',
        withdrawalDeadline: '2026-04-24',
      },
      "Tuesday, April 21, 2026 4 p.m. Deadline for candidates seeking Appeals Court, Circuit Court, District Court, or Probate Court judgeships to file nonpartisan nominating petitions, Affidavit of Identity, and Affidavit of Constitutional Qualification for the August Primary. Withdrawal deadline elapses at 5 p.m. on April 24.",
    ),
    ...cases(
      2026,
      PRIMARY,
      PRIMARY_COURTS,
      'primary-write-in',
      { track: 'write_in', closesOn: '2026-07-24', closesTime: '16:00' },
      "Friday, July 24, 2026 4 p.m. Write-in candidates' Declaration of Intent form for August Primary due to respective filing official.",
    ),
  ],
};
