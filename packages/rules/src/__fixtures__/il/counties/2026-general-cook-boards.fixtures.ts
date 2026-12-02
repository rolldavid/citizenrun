// The Cook County Board of Commissioners and the first and second districts of the Board of Review
// at the March 17, 2026 general primary and the November 3, 2026 general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COOK_BOARD_OF_REVIEW_1, COOK_BOARD_OF_REVIEW_2, COOK_COUNTY_BOARD } from './offices.ts';

const OFFICES =
  'GENERAL PRIMARY ELECTION MARCH 17, 2026 … TO BE NOMINATED: … • Members of Board of Review (in counties with elected boards of review, including Cook County) … • County Board Members (Counties under township organization) … GENERAL ELECTION NOVEMBER 3, 2026 … TO BE ELECTED: … • Members of Board of Review (in counties with elected boards of review, including Cook County) … • County Board Members (Counties under township organization)';

const ELECTED: readonly ContestRef[] = [
  { date: '2026-03-17', kind: 'primary', party: 'democratic' },
  { date: '2026-03-17', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2026 Election & Campaign Finance Calendar (DeKalb County Clerk copy)',
    url: 'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/2026electioncalendar_639195482386592052.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'fe828624b53448a36389dc10f52080477ecd5d2709bac5f959a5ee607d01eb0d',
  },
  contests: [
    {
      id: 'il-2026-cook-county-board-contests',
      office: COOK_COUNTY_BOARD,
      year: 2026,
      expect: ELECTED,
      quote: OFFICES,
    },
    {
      id: 'il-2026-cook-board-of-review-1-contests',
      office: COOK_BOARD_OF_REVIEW_1,
      year: 2026,
      expect: ELECTED,
      quote: OFFICES,
    },
    {
      id: 'il-2026-cook-board-of-review-2-contests',
      office: COOK_BOARD_OF_REVIEW_2,
      year: 2026,
      expect: ELECTED,
      quote: OFFICES,
    },
  ],
  cases: [],
};
