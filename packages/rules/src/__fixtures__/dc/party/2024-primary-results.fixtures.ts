// The June 4, 2024 primary's party committee contests, from the Board of Elections' certified
// results: the Republican Party's national committeeman, committeewoman and ward chairmen were on
// the ballot, and no Democratic committee seat was.
import type { RulesFixture } from '../../../types.ts';
import { DEMOCRATIC_COMMITTEE, REPUBLICAN_COMMITTEE } from './offices.ts';

const TITLE = 'June, 4 2024 Primary Election - Certified Results';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title: 'District of Columbia Board of Elections, June 4, 2024 Primary Election, Certified Results',
    url: 'https://electionresults.dcboe.org/Downloads/Reports/June_4_2024_Primary_Election_Certified_Results.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b9325de594ca69d503f1a596f6799ec3a6ae48034cd469d373d5a4e52867fdff',
  },
  contests: [
    {
      id: 'dc-2024-no-democratic-committee',
      office: DEMOCRATIC_COMMITTEE,
      year: 2024,
      expect: [],
      quote: `${TITLE} … DEM DEMOCRATIC PRESIDENTIAL PREFERENCE CITYWIDE … DEM DELEGATE TO THE HOUSE OF REPRESENTATIVES FROM THE DISTRICT OF COLUMBIA … DEM UNITED STATES SENATOR CITYWIDE … DEM UNITED STATES REPRESENTATIVE CITYWIDE … REP DELEGATE TO THE HOUSE OF REPRESENTATIVES FROM THE DISTRICT OF COLUMBIA`,
    },
    {
      id: 'dc-2024-republican-committee-contests',
      office: REPUBLICAN_COMMITTEE,
      year: 2024,
      expect: [{ date: '2024-06-04', kind: 'primary', party: 'republican' }],
      quote: `${TITLE} … REP NATIONAL COMMITTEEMAN CITYWIDE … REP NATIONAL COMMITTEEWOMAN CITYWIDE … REP WARD ONE CHAIRMAN … REP WARD EIGHT CHAIRMAN`,
    },
  ],
  cases: [],
};
