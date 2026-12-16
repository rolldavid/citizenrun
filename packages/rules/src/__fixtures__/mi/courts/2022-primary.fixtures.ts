import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2022, cases, contestsOf, cycle } from './offices.ts';

// The 2022 August nonpartisan primary of the Court of Appeals, circuit, probate and district courts:
// the incumbents' affidavits of candidacy (the 134th day before), the nominating petitions (the
// fifteenth Tuesday before) and the write-in declarations (the second Friday before).
const PRIMARY = { date: '2022-08-02', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: contestsOf(2022, PRIMARY_COURTS, cycle('2022-08-02', '2022-11-08'), "August 2, 2022 STATE PRIMARY ELECTION"),
  cases: [
    ...cases(
      2022,
      PRIMARY,
      PRIMARY_COURTS,
      'incumbent',
      { track: 'incumbent', closesOn: '2022-03-21', withdrawalDeadline: '2022-03-24' },
      "By 5:00 p.m., March 21, 2022 Incumbent Appeals Court, Circuit Court, District Court and Probate Court judges file Affidavit of Candidacy and Affidavit of Identity for the August primary. Withdrawal deadline elapses at 5:00 p.m. on March 24.",
    ),
    ...cases(
      2022,
      PRIMARY,
      PRIMARY_COURTS,
      'petition',
      {
        track: 'nonpartisan',
        closesOn: '2022-04-19',
        closesTime: '16:00',
        withdrawalDeadline: '2022-04-22',
      },
      "By 4:00 p.m., April 19, 2022 Candidates seeking Appeals Court, Circuit Court, District Court or Probate Court judgeships file nonpartisan nominating petitions, Affidavit of Identity and Affidavit of Constitutional Qualification for the August primary. Withdrawal deadline elapses at 5:00 p.m. on April 22.",
    ),
    ...cases(
      2022,
      PRIMARY,
      PRIMARY_COURTS,
      'primary-write-in',
      { track: 'write_in', closesOn: '2022-07-22', closesTime: '16:00' },
      "By 4:00 p.m., July 22, 2022 Write-in candidates other than write-in candidates who seek precinct delegate positions file Declaration of Intent forms for the August primary.",
    ),
  ],
};
