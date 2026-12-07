// The June 21, 2022 primary's party committee contests, from the Board of Elections' certified
// results: the Democratic Party's national, at-large and ward committee members and the Republican
// Party's ward chairpersons were on the ballot.
import type { RulesFixture } from '../../../types.ts';
import { DEMOCRATIC_COMMITTEE, REPUBLICAN_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, June 21, 2022 Primary Election, Certified Results',
    url: 'https://electionresults.dcboe.org/Downloads/Reports/June_21_2022_Primary_Election_Certified_Results.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5f794e7f005e997e4caceece1e1c59144c7574345ce85f86e756d2616e3fd084',
  },
  contests: [
    {
      id: 'dc-2022-democratic-committee-contests',
      office: DEMOCRATIC_COMMITTEE,
      year: 2022,
      expect: [{ date: '2022-06-21', kind: 'primary', party: 'democratic' }],
      quote:
        'District of Columbia - Board of Elections ***June, 21 2022 Primary Election*** Certified Results … DEM NATIONAL COMMITTEEMAN … DEM NATIONAL COMMITTEEWOMAN … DEM AT-LARGE COMMITTEEMAN … DEM AT-LARGE COMMITTEEWOMAN … DEM COMMITTEEMAN WARD ONE … DEM COMMITTEEWOMAN WARD EIGHT',
    },
    {
      id: 'dc-2022-republican-committee-contests',
      office: REPUBLICAN_COMMITTEE,
      year: 2022,
      expect: [{ date: '2022-06-21', kind: 'primary', party: 'republican' }],
      quote:
        'District of Columbia - Board of Elections ***June, 21 2022 Primary Election*** Certified Results … REP CHAIRPERSON WARD ONE … REP CHAIRPERSON WARD EIGHT',
    },
  ],
  cases: [],
};
