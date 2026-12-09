// Greenlee County's 2024 election dates: the primary of July 30 (Laws 2024, ch. 1, § 20) and the
// general of November 5, candidate nomination papers and petitions from March 2 to April 1, and the
// write-in nomination paper due June 20 for the primary and September 26 for the general (the
// fortieth day before each, 16-312(B) as it then read).
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES, evenYearContests } from './offices.ts';

const PRIMARY = { date: '2024-07-30', kind: 'primary', party: null } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, Arizona: 2024 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2024-Election-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e29c842789ee5e85e1b8aa69e3457cd3d4f126da1a1f454bb849481e736d1ad9',
  },
  contests: [
    {
      id: 'az-2024-muni-town-council-contests',
      office: MUNICIPAL_OFFICES.townCouncil,
      year: 2024,
      expect: evenYearContests('2024-07-30', '2024-11-05'),
      quote:
        'PRIMARY ELECTION DAY July 30, 2024 … GENERAL ELECTION DAY November 5, 2024 * Dates reflect consolidated election dates pursuant to A.R.S §16-204',
    },
  ],
  cases: [
    {
      id: 'az-2024-muni-nomination-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', closesOn: '2024-04-01' }],
      quote: 'Candidate Nomination Petitions & Papers March 2, 2024 – April 1, 2024',
    },
    {
      id: 'az-2024-muni-write-in-primary-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2024-06-20' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates June 20, 2024',
    },
    {
      id: 'az-2024-muni-write-in-general-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-09-26' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates September 26, 2024',
    },
  ],
};
