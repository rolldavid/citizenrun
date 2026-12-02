// The April 6, 2027 consolidated election: nonpartisan, independent and new-party papers 141 to 134 days before it.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, NONPARTISAN_OFFICES, casesFor } from './offices.ts';

const FILING =
  "For the Tuesday, April 6, 2027, Consolidated Election the candidate filing period for new political parties, independent and nonpartisan candidates is Monday, November 16, 2026 – Monday, November 23, 2026.";
const WRITE_IN =
  "Thursday, February 4: Last day to file a notarized declaration of intent to be a write–in candidate";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: 2027 Candidate Information",
    url: "https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2027-info-candidates",
    retrievedOn: '2026-12-01',
    sha256: 'fc17ddff26d7276477ee97a08355dfc75383d1dc28a6ac8270ec75a862d0810d',
  },
  contests: [],
  cases: [
    ...casesFor('il-2027-consolidated', MUNICIPAL_PARTISAN_OFFICES, { date: '2027-04-06', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2026-11-16', closesOn: '2026-11-23' }], FILING),
    ...casesFor('il-2027-consolidated', NONPARTISAN_OFFICES, { date: '2027-04-06', kind: 'general', party: null }, [{ track: 'nonpartisan', opensOn: '2026-11-16', closesOn: '2026-11-23' }, { track: 'write_in', closesOn: '2027-02-04' }], `${FILING} … ${WRITE_IN}`),
  ],
};
