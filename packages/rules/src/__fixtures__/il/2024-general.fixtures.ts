// The November 5, 2024 general election: independent and new-party papers, the last under the window before P.A. 103-600.
import type { RulesFixture } from '../../types.ts';
import { COUNTY_OFFICES, JUDICIAL_OFFICES, STATE_BOARD_OFFICES, casesFor } from './offices.ts';

const FILING =
  "CANDIDATE FILING PERIODS Federal, State, and County FILING PERIOD PETITION CIRCULATION … New Political Parties and Independents June 17 – June 24, 2024 (10 ILCS 5/10-4, 10-6) March 26, 2024";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "State of Illinois 2024 Candidate’s Guide (Kankakee County Clerk copy)",
    url: "https://www.kankakeecountyclerk.gov/wp-content/uploads/2024-Candidates-Guide.pdf",
    retrievedOn: '2026-12-01',
    sha256: '2ddc9472257d671b5a722b92177e95b9f738abd25ea3727bf02e9c943b6b886b',
  },
  contests: [],
  cases: [
    ...casesFor('il-2024-general', STATE_BOARD_OFFICES, { date: '2024-11-05', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2024-06-17', closesOn: '2024-06-24' }], FILING),
    ...casesFor('il-2024-general', COUNTY_OFFICES, { date: '2024-11-05', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2024-06-17', closesOn: '2024-06-24' }], FILING),
    ...casesFor('il-2024-general', JUDICIAL_OFFICES, { date: '2024-11-05', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2024-06-17', closesOn: '2024-06-24' }], FILING),
  ],
};
