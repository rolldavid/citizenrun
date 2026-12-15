import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_COURTS, SOURCE_2020, SUPREME, cases, contestsOf } from './offices.ts';

// The 2020 November general: the justices of the Supreme Court (nominated at the parties' fall
// conventions, with the incumbents' affidavits and the qualifying petitions of candidates without
// party affiliation) and the write-in declarations of every court (the second Friday before).
const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2020,
  contests: contestsOf(2020, SUPREME, [GENERAL], "November 3, 2020 STATE GENERAL ELECTION"),
  cases: [
    ...cases(
      2020,
      GENERAL,
      SUPREME,
      'incumbent',
      { track: 'incumbent', closesOn: '2020-07-06' },
      "By 5:00 p.m., July 6, 2020 Incumbent Supreme Court Justices file Affidavit of Identity and Affidavit of Candidacy forms for the November general election.",
    ),
    ...cases(
      2020,
      GENERAL,
      SUPREME,
      'qualifying',
      { track: 'nonpartisan', closesOn: '2020-07-16', closesTime: '16:00' },
      "Candidates without political party affiliation who seek a partisan office or the office of Supreme Court Justice must file a qualifying petition no later than 4:00 p.m., July 16, 2020.",
    ),
    ...cases(
      2020,
      GENERAL,
      [...SUPREME, ...PRIMARY_COURTS],
      'general-write-in',
      { track: 'write_in', closesOn: '2020-10-23', closesTime: '16:00' },
      "By 4:00 p.m., Oct. 23, 2020 Write-in candidates file Declaration of Intent forms for the November general election.",
    ),
  ],
};
