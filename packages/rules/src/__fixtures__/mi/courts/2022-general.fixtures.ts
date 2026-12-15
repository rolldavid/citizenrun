import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2022, SUPREME, cases, contestsOf } from './offices.ts';

// The 2022 November general: the justices of the Supreme Court (nominated at the parties' fall
// conventions, with the incumbents' affidavits and the qualifying petitions of candidates without
// party affiliation) and the write-in declarations of every court (the second Friday before).
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: contestsOf(2022, SUPREME, [GENERAL], "November 8, 2022 STATE GENERAL ELECTION"),
  cases: [
    ...cases(
      2022,
      GENERAL,
      SUPREME,
      'incumbent',
      { track: 'incumbent', closesOn: '2022-07-05' },
      "By 5:00 p.m., July 5, 2022 Incumbent Supreme Court Justices file Affidavit of Identity and Affidavit of Candidacy forms for the November general election.",
    ),
    ...cases(
      2022,
      GENERAL,
      SUPREME,
      'qualifying',
      { track: 'nonpartisan', closesOn: '2022-07-21', closesTime: '16:00' },
      "Candidates without political party affiliation who seek a partisan office or the office of Supreme Court Justice must file a qualifying petition no later than 4:00 p.m., July 21, 2022.",
    ),
    ...cases(
      2022,
      GENERAL,
      [...SUPREME, ...PRIMARY_COURTS],
      'general-write-in',
      { track: 'write_in', closesOn: '2022-10-28', closesTime: '16:00' },
      "By 4:00 p.m., Oct. 28, 2022 Write-in candidates file Declaration of Intent forms for the November general election.",
    ),
  ],
};
