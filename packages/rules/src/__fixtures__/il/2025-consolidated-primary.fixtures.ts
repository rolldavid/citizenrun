// The February 25, 2025 consolidated primary: municipal party petitions, the first under P.A. 103-586.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, casesFor } from './offices.ts';

const ELECTIONS =
  "For the Tuesday, February 25, 2025 Consolidated Primary Election the candidate filing period for established party candidates and nonpartisan municipalities is Monday, October 21, 2024 – Monday, October 28, 2024. For the Tuesday, April 1, 2025 Consolidated Election the candidate filing period for new political parties, nonpartisan and independent candidates is Tuesday, November 12 – Monday, November 18.";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: 2025 Candidate Information",
    url: "https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2025-info-candidates",
    retrievedOn: '2026-12-01',
    sha256: 'b04258734f9a374a16c97a2d9def621f1154e4459c746c1da8dba8a660178383',
  },
  contests: [
    {
      id: 'il-2025-mayor-contests',
      office: MUNICIPAL_PARTISAN_OFFICES.mayor,
      year: 2025,
      expect: [
        { date: '2025-02-25', kind: 'primary', party: 'democratic' },
        { date: '2025-02-25', kind: 'primary', party: 'republican' },
        { date: '2025-04-01', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    ...casesFor('il-2025-consolidated-primary', MUNICIPAL_PARTISAN_OFFICES, { date: '2025-02-25', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2024-10-21', closesOn: '2024-10-28' }], ELECTIONS),
  ],
};
