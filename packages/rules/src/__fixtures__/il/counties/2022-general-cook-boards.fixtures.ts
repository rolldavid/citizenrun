// The Cook County Board of Commissioners and all three districts of the Board of Review at the June
// 28, 2022 general primary (P.A. 102-15) and the November 8, 2022 general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import {
  COOK_BOARD_OF_REVIEW_1,
  COOK_BOARD_OF_REVIEW_2,
  COOK_BOARD_OF_REVIEW_3,
  COOK_COUNTY_BOARD,
} from './offices.ts';

const OFFICES =
  'GENERAL PRIMARY ELECTION JUNE 28, 2022 … TO BE NOMINATED: … • Members of Board of Review (in counties with elected boards of review, including Cook County) … • County Board Members (Counties under township organization) … GENERAL ELECTION NOVEMBER 8, 2022 … TO BE ELECTED: … • Members of Board of Review (in counties with elected boards of review, including Cook County) … • County Board Members (Counties under township organization)';

const ELECTED: readonly ContestRef[] = [
  { date: '2022-06-28', kind: 'primary', party: 'democratic' },
  { date: '2022-06-28', kind: 'primary', party: 'republican' },
  { date: '2022-11-08', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2022 Election & Campaign Finance Calendar (Menard County copy)',
    url: 'https://menardcountyil.gov/files/7616/4208/7064/2022ElectionCalendar_637752429002330261.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'a3978eb522fb9b03ec705cfc999320bba293dd83228fe03bbe580ca66bcfac07',
  },
  contests: [
    {
      id: 'il-2022-cook-county-board-contests',
      office: COOK_COUNTY_BOARD,
      year: 2022,
      expect: ELECTED,
      quote: OFFICES,
    },
    {
      id: 'il-2022-cook-board-of-review-1-contests',
      office: COOK_BOARD_OF_REVIEW_1,
      year: 2022,
      expect: ELECTED,
      quote: OFFICES,
    },
    {
      id: 'il-2022-cook-board-of-review-2-contests',
      office: COOK_BOARD_OF_REVIEW_2,
      year: 2022,
      expect: ELECTED,
      quote: OFFICES,
    },
    {
      id: 'il-2022-cook-board-of-review-3-contests',
      office: COOK_BOARD_OF_REVIEW_3,
      year: 2022,
      expect: ELECTED,
      quote: OFFICES,
    },
  ],
  cases: [],
};
