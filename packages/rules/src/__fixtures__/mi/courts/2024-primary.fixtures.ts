import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2024, cases, contestsOf, cycle } from './offices.ts';

// The 2024 August nonpartisan primary of the Court of Appeals, circuit, probate and district courts:
// the incumbents' affidavits of candidacy (the 134th day before), the nominating petitions (the
// fifteenth Tuesday before) and the write-in declarations (the second Friday before).
const PRIMARY = { date: '2024-08-06', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: contestsOf(2024, PRIMARY_COURTS, cycle('2024-08-06', '2024-11-05'), "August 6, 2024 Primary November 5, 2024 General"),
  cases: [
    ...cases(
      2024,
      PRIMARY,
      PRIMARY_COURTS,
      'incumbent',
      { track: 'incumbent', closesOn: '2024-03-25', withdrawalDeadline: '2024-03-28' },
      "Monday, March 25, 2024 5:00 p.m. Deadline for incumbent Appeals Court, Circuit Court, District Court and Probate Court judges to file Affidavit of Candidacy and Affidavit of Identity for the August primary. Withdrawal deadline elapses at 5:00 p.m. on March 28.",
    ),
    ...cases(
      2024,
      PRIMARY,
      PRIMARY_COURTS,
      'petition',
      {
        track: 'nonpartisan',
        closesOn: '2024-04-23',
        closesTime: '16:00',
        withdrawalDeadline: '2024-04-26',
      },
      "Tuesday, April 23, 2024 4:00 p.m. Deadline for candidates seeking Appeals Court, Circuit Court, District Court or Probate Court judgeships to file nonpartisan nominating petitions, Affidavit of Identity, and Affidavit of Constitutional Qualification for the August primary. Withdrawal deadline elapses at 5:00 p.m. on April 26.",
    ),
    ...cases(
      2024,
      PRIMARY,
      PRIMARY_COURTS,
      'primary-write-in',
      { track: 'write_in', closesOn: '2024-07-26', closesTime: '16:00' },
      "Friday, July 26, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.",
    ),
  ],
};
