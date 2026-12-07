// The Regents' seats up in 2026, from the Secretary of State's "2026 Offices Up For Election" page
// (the owner's saved copy, D-990): the Second, Sixth and Seventh Congressional Districts, six-year
// terms. The days are the calendar's.
import type { RulesFixture } from '../../../types.ts';
import { REGENT_DISTRICT_6, REGENT_DISTRICT_7 } from './offices.ts';

const EXPECT = [
  { date: '2026-06-30', kind: 'primary', party: 'democratic' },
  { date: '2026-06-30', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
] as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: '2026 Offices Up For Election',
    url: 'https://www.coloradosos.gov/pubs/elections/vote/officeUpForElection.html',
    retrievedOn: '2026-12-06',
    sha256: '34782d7b7434b157b8313cb0a207fdabbb743ba84a3ef0c48eaf991724cdc1fc',
  },
  contests: [
    {
      id: 'co-2026-officesUp-regentDistrict6',
      office: REGENT_DISTRICT_6,
      year: 2026,
      expect: EXPECT,
      quote: 'University of Colorado Board of Regents 6 6 Years',
    },
    {
      id: 'co-2026-officesUp-regentDistrict7',
      office: REGENT_DISTRICT_7,
      year: 2026,
      expect: EXPECT,
      quote: 'University of Colorado Board of Regents 7 6 Years',
    },
  ],
  cases: [],
};
