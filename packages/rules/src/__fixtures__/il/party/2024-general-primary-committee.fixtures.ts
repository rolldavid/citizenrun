// Chicago's ward committeepersons at the March 19, 2024 general primary, the last under the windows
// before P.A. 103-586.
import type { RulesFixture } from '../../../types.ts';
import { WARD_OR_TOWNSHIP_COMMITTEEPERSON } from './offices.ts';

const ELECTED =
  'GENERAL PRIMARY ELECTION MARCH 19, 2024 … TO BE ELECTED: • Delegates and Alternate Delegates (in accordance with approved Delegate Selection Plans) • Precinct Committeepersons (all counties, excluding Cook) • Ward Committeepersons (City of Chicago)';
const FILING =
  'MONDAY, NOVEMBER 27, 2023 ESTABLISHED PARTY FILING First day for candidates of established political parties to file original nomination papers. … Candidates for county offices, ward committeepersons (City of Chicago), and precinct committeepersons (in counties containing a population less than 2,000,000) will file with the county clerk. … MONDAY, DECEMBER 4, 2023 ESTABLISHED PARTY FILING Last day for candidates of established political parties to file original nomination papers.';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title:
      'State of Illinois 2024 Election & Campaign Finance Calendar (Peoria County Election Commission copy)',
    url: 'https://www.peoriaelections.gov/DocumentCenter/View/899/2024-Election-Calendar',
    retrievedOn: '2026-12-02',
    sha256: 'a65109546168f09379502a61c6b33aa357e10ab60d8cbadff038f7e4760b9b01',
  },
  contests: [
    {
      id: 'il-2024-cook-committee-contests',
      office: WARD_OR_TOWNSHIP_COMMITTEEPERSON,
      year: 2024,
      expect: [
        { date: '2024-03-19', kind: 'primary', party: 'democratic' },
        { date: '2024-03-19', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'il-2024-primary-chicagoWardCommitteeperson',
      office: WARD_OR_TOWNSHIP_COMMITTEEPERSON,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2023-11-27', closesOn: '2023-12-04' }],
      quote: `${ELECTED} … ${FILING}`,
    },
  ],
};
