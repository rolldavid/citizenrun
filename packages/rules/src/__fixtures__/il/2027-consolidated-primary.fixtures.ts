// The February 23, 2027 consolidated primary: municipal party petitions 127 to 120 days before it.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, casesFor } from './offices.ts';

const ELECTIONS =
  "For the Tuesday, February 23, 2027, Consolidated Primary Election the candidate filing period for established party candidates and nonpartisan municipalities is Monday, October 19, 2026 – Monday, October 26, 2026. Petition circulation begins on July 28, 2026. For the Tuesday, April 6, 2027, Consolidated Election the candidate filing period for new political parties, independent and nonpartisan candidates is Monday, November 16, 2026 – Monday, November 23, 2026.";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: 2027 Candidate Information",
    url: "https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2027-info-candidates",
    retrievedOn: '2026-12-01',
    sha256: 'fc17ddff26d7276477ee97a08355dfc75383d1dc28a6ac8270ec75a862d0810d',
  },
  contests: [
    {
      id: 'il-2027-alderperson-contests',
      office: MUNICIPAL_PARTISAN_OFFICES.alderperson,
      year: 2027,
      expect: [
        { date: '2027-02-23', kind: 'primary', party: 'democratic' },
        { date: '2027-02-23', kind: 'primary', party: 'republican' },
        { date: '2027-04-06', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    ...casesFor('il-2027-consolidated-primary', MUNICIPAL_PARTISAN_OFFICES, { date: '2027-02-23', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2026-10-19', closesOn: '2026-10-26' }], ELECTIONS),
  ],
};
