// Greenlee County's 2026 election dates: the primary of July 21 (16-204(E)(1) as Laws 2026, ch. 1
// amended it) and the general of November 3, candidate nomination papers and petitions due
// March 23, and the write-in nomination paper due May 22 for the primary and September 4 for the
// general (the sixtieth day before each, 16-312(B) from 26 September 2025). The calendar opens
// filing on Monday, February 23; the 150th day before the primary was Saturday, February 21, so
// only the closing dates are compared.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES, evenYearContests } from './offices.ts';

const PRIMARY = { date: '2026-07-21', kind: 'primary', party: null } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, Arizona: 2026 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Election-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
  },
  contests: [
    {
      id: 'az-2026-muni-town-council-contests',
      office: MUNICIPAL_OFFICES.townCouncil,
      year: 2026,
      expect: evenYearContests('2026-07-21', '2026-11-03'),
      quote:
        'PRIMARY ELECTION DAY July 21, 2026 … GENERAL ELECTION DAY November 3, 2026 … * Dates reflect consolidated election dates pursuant to A.R.S §16-204',
    },
  ],
  cases: [
    {
      id: 'az-2026-muni-nomination-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', closesOn: '2026-03-23' }],
      quote: 'Candidate Nomination Petitions & Papers February 23, 2026 – March 23, 2026',
    },
    {
      id: 'az-2026-muni-write-in-primary-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2026-05-22' }],
      quote: 'Nomination Papers for Write-In Candidates February 23, 2026 – May 22, 2026',
    },
    {
      id: 'az-2026-muni-write-in-general-town-council',
      office: MUNICIPAL_OFFICES.townCouncil,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-09-04' }],
      quote: 'Nomination Papers for Write-In Candidates June 8, 2026 - September 4, 2026',
    },
  ],
};
