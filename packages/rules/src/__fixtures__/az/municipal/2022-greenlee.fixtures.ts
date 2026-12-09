// Greenlee County's 2022 election dates (its consolidated dates under A.R.S. 16-204): candidate
// nomination papers and petitions due April 4, the write-in nomination paper June 23 for the
// primary of August 2 and September 29 for the general of November 8 (the fortieth day before
// each, 16-312(B) as it then read). The calendar opens filing on Monday, March 7; the 150th day
// before the primary was Saturday, March 5, so only the closing dates are compared.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES, evenYearContests } from './offices.ts';

const PRIMARY = { date: '2022-08-02', kind: 'primary', party: null } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, Arizona: 2022 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates-1.pdf',
    retrievedOn: '2026-12-08',
    sha256: '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
  },
  contests: [
    {
      id: 'az-2022-muni-town-council-contests',
      office: MUNICIPAL_OFFICES.townCouncil,
      year: 2022,
      expect: evenYearContests('2022-08-02', '2022-11-08'),
      quote:
        'PRIMARY ELECTION DAY August 2, 2022 … GENERAL ELECTION DAY November 8, 2022 * Dates reflect consolidated election dates pursuant to A.R.S §16-204',
    },
  ],
  cases: [
    {
      id: 'az-2022-muni-nomination-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', closesOn: '2022-04-04' }],
      quote: 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022',
    },
    {
      id: 'az-2022-muni-write-in-primary-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-06-23' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates June 23, 2022',
    },
    {
      id: 'az-2022-muni-write-in-general-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-09-29' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates September 29, 2022',
    },
  ],
};
