// Cook County's township committeepersons at the March 17, 2026 general primary, the first under
// P.A. 103-586.
import type { RulesFixture } from '../../../types.ts';
import { WARD_OR_TOWNSHIP_COMMITTEEPERSON } from './offices.ts';

const ELECTED =
  'GENERAL PRIMARY ELECTION MARCH 17, 2026 … TO BE ELECTED: • Precinct committeepersons (all counties, excluding Cook) • Township committeepersons (Cook County)';
const FILING =
  'MONDAY, OCTOBER 27, 2025 ESTABLISHED PARTY FILING – FIRST DAY First day for candidates of established political parties to file original nomination papers (must include statement of candidacy and original petition sheets signed by voters and circulators). … Candidates for county offices, township committeepersons (Cook County), and precinct committeepersons (in counties containing a population less than 2,000,000) will file with the county clerk. … MONDAY, NOVEMBER 3, 2025 ESTABLISHED PARTY FILING – LAST DAY Last day for candidates of established political parties to file original nomination papers';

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
      id: 'il-2026-cook-committee-contests',
      office: WARD_OR_TOWNSHIP_COMMITTEEPERSON,
      year: 2026,
      expect: [
        { date: '2026-03-17', kind: 'primary', party: 'democratic' },
        { date: '2026-03-17', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'il-2026-primary-cookTownshipCommitteeperson',
      office: WARD_OR_TOWNSHIP_COMMITTEEPERSON,
      contest: { date: '2026-03-17', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2025-10-27', closesOn: '2025-11-03' }],
      quote: `${ELECTED} … ${FILING}`,
    },
  ],
};
