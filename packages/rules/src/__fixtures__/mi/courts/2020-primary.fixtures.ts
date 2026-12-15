import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2020, cases, contestsOf, cycle } from './offices.ts';

// The 2020 August nonpartisan primary of the Court of Appeals, circuit, probate and district courts:
// the incumbents' affidavits of candidacy (the 134th day before), the nominating petitions (the
// fifteenth Tuesday before) and the write-in declarations (the second Friday before).
const PRIMARY = { date: '2020-08-04', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2020,
  contests: contestsOf(2020, PRIMARY_COURTS, cycle('2020-08-04', '2020-11-03'), "August 4, 2020 STATE PRIMARY ELECTION"),
  cases: [
    ...cases(
      2020,
      PRIMARY,
      PRIMARY_COURTS,
      'incumbent',
      { track: 'incumbent', closesOn: '2020-03-23', withdrawalDeadline: '2020-03-26' },
      "By 5:00 p.m., March 23, 2020 Incumbent Appeals Court, Circuit Court, District Court and Probate Court judges file Affidavit of Candidacy and Affidavit of Identity for the August primary. Withdrawal deadline elapses at 5:00 p.m. on March 26.",
    ),
    ...cases(
      2020,
      PRIMARY,
      PRIMARY_COURTS,
      'petition',
      {
        track: 'nonpartisan',
        closesOn: '2020-04-21',
        closesTime: '16:00',
        withdrawalDeadline: '2020-04-24',
      },
      "By 4:00 p.m., April 21, 2020 Candidates seeking Appeals Court, Circuit Court, District Court or Probate Court judgeships file nonpartisan nominating petitions, Affidavit of Identity and Affidavit of Constitutional Qualification for the August primary. Withdrawal deadline elapses at 5:00 p.m. on April 24.",
    ),
    ...cases(
      2020,
      PRIMARY,
      PRIMARY_COURTS,
      'primary-write-in',
      { track: 'write_in', closesOn: '2020-07-24', closesTime: '16:00' },
      "By 4:00 p.m., July 24, 2020 Write-in candidates other than write-in candidates who seek precinct delegate positions file Declaration of Intent forms for the August primary.",
    ),
  ],
};
