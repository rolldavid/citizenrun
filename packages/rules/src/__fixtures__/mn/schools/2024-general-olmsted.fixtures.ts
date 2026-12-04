// The 2024 filing periods in Olmsted County: Rochester Public Schools in the early period of a district with a primary (84 to 70 days before August 13), the county's other school districts in the late period (98 to 84 days before November 5, before 2026).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD, SCHOOL_BOARD_WITH_PRIMARY } from './offices.ts';

const EARLY =
  'In Olmsted County, federal, state, county, Rochester Public Schools, and City of Rochester offices must file from May 21, 2024, until June 4, 2024, at 5 p.m.';
const LATE =
  'All cities and schools in Olmsted County, excluding Rochester, will file in the late filing period from July 30, 2024, until August 13, 2024, at 5 p.m.';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'Olmsted County: Candidate filing periods for 2024 General Election',
    url: 'https://www.olmstedcounty.gov/government/county-news-events/press-releases/candidate-filing-periods-2024-general-election',
    retrievedOn: '2026-12-04',
    sha256: '16228310c8a93f98ab7e780127f6e38274f31eb708a3a9eef5a30d57764d4ed0',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2024-school-primary-rochester',
      office: SCHOOL_BOARD_WITH_PRIMARY,
      contest: { date: '2024-08-13', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-05-21', closesOn: '2024-06-04' }],
      quote: EARLY,
    },
    {
      id: 'mn-2024-school-general-olmsted',
      office: SCHOOL_BOARD,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-07-30', closesOn: '2024-08-13' }],
      quote: LATE,
    },
  ],
};
