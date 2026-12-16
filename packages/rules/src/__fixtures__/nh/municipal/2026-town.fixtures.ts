// The Town of Salem's notice of open elected positions for its March 2026 town election and the
// candidate filing period (RSA 669:1, I; 669:19; 652:20).
import type { RulesFixture } from '../../../types.ts';
import { townElectionParts } from './offices.ts';

const parts = townElectionParts(
  2026,
  { election: '2026-03-10', opens: '2026-01-21', closes: '2026-01-30' },
  {
    election:
      'The Town of Salem is now accepting candidate filings for several elected positions that will appear on the ballot for the Town Election scheduled for March 10, 2026.',
    filing:
      'The candidate filing period begins on January 21, 2026, at 8:30 a.m. and ends on January 30, 2026, at 5:00 p.m.',
  },
  true,
);

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title: 'Town of Salem: Notice of Open Elected Positions for the 2026 Town Election',
    url: 'https://news.salemnh.gov/notice-of-open-elected-positions-for-the-2026-town-election/',
    retrievedOn: '2026-12-16',
    sha256: 'acf55a9ce840e6f61dc9637c517bad4318abc9a12936efbc62b596a467d0c67c',
  },
  contests: parts.contests,
  cases: parts.cases,
};
