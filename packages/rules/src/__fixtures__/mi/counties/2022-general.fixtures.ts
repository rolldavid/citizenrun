import type { RulesFixture } from '../../../types.ts';
import { GUBERNATORIAL, SOURCE_2022, cases } from './offices.ts';

// The Bureau of Elections' 2022 booklet: qualifying petitions of candidates without party
// affiliation by 21 July (the 110th day before the November 8 general), withdrawal by 25 July (the
// third day after is Sunday 24 July), and write-in declarations by 28 October.
const QUOTE_QUALIFYING =
  'By 4:00 p.m., July 21, 2022 Candidates without political party affiliation seeking partisan offices file qualifying petitions and Affidavit of Identity for the November general election. Withdrawal deadline elapses at 4:00 p.m. on July 25.';
const QUOTE_WRITE_IN =
  'By 4:00 p.m., Oct. 28, 2022 Write-in candidates file Declaration of Intent forms for the November general election.';
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: [],
  cases: [
    ...cases(
      2022,
      GENERAL,
      GUBERNATORIAL,
      'independent',
      {
        track: 'independent',
        closesOn: '2022-07-21',
        closesTime: '16:00',
        withdrawalDeadline: '2022-07-25',
      },
      QUOTE_QUALIFYING,
    ),
    ...cases(
      2022,
      GENERAL,
      GUBERNATORIAL,
      'general-write-in',
      { track: 'write_in', closesOn: '2022-10-28', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
