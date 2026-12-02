// The April 1, 2025 consolidated election: the 141st day before it fell on Veterans' Day, 11 November 2024, and the window opened the next day.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, NONPARTISAN_OFFICES, casesFor } from './offices.ts';

const FILING =
  "For the Tuesday, April 1, 2025 Consolidated Election the candidate filing period for new political parties, nonpartisan and independent candidates is Tuesday, November 12 – Monday, November 18.";
const WRITE_IN =
  "Thursday, January 30: Last day to file a notarized declaration of intent to be a write–in candidate";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: 2025 Candidate Information",
    url: "https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2025-info-candidates",
    retrievedOn: '2026-12-01',
    sha256: 'b04258734f9a374a16c97a2d9def621f1154e4459c746c1da8dba8a660178383',
  },
  contests: [],
  cases: [
    ...casesFor('il-2025-consolidated', MUNICIPAL_PARTISAN_OFFICES, { date: '2025-04-01', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2024-11-12', closesOn: '2024-11-18' }], FILING),
    ...casesFor('il-2025-consolidated', NONPARTISAN_OFFICES, { date: '2025-04-01', kind: 'general', party: null }, [{ track: 'nonpartisan', opensOn: '2024-11-12', closesOn: '2024-11-18' }, { track: 'write_in', closesOn: '2025-01-30' }], `${FILING} … ${WRITE_IN}`),
  ],
};
