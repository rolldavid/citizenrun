// The March 17, 2026 general primary, the first under P.A. 103-586.
import type { RulesFixture } from '../../types.ts';
import { COUNTY_OFFICES, JUDICIAL_OFFICES, STATE_BOARD_OFFICES, casesFor } from './offices.ts';

const FILING =
  "Important Dates for the March 17, 2026, Primary Election … Monday, October 27 – Monday, November 3: Nomination paper filing period for established political party candidates.";
const WRITE_IN =
  "Thursday, January 15: Last day to file a notarized declaration of intent to be a write-in candidate.";
const FILERS =
  "Federal, State and Judicial candidates file with the Illinois State Board of Elections. Candidates for Countywide offices, County Commissioner, the Metropolitan Water Reclamation District, the Board of Review and Township Committeeperson, file with the Cook County Clerk’s office.";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: Important Dates for the March 17, 2026, Primary Election (updated 7/31/2025)",
    url: "https://www.cookcountyclerkil.gov/sites/default/files/pdfs/important-dates-and-signature-requirements-handout_031726_updated073125.pdf",
    retrievedOn: '2026-12-01',
    sha256: '9f5b566446ddf6991d75d8e4e16fc89b69ea4195543109c11be2a5c02ce94932',
  },
  contests: [],
  cases: [
    ...casesFor('il-2026-primary', STATE_BOARD_OFFICES, { date: '2026-03-17', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2025-10-27', closesOn: '2025-11-03' }, { track: 'write_in', closesOn: '2026-01-15' }], `${FILERS} … ${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2026-primary', COUNTY_OFFICES, { date: '2026-03-17', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2025-10-27', closesOn: '2025-11-03' }, { track: 'write_in', closesOn: '2026-01-15' }], `${FILERS} … ${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2026-primary', JUDICIAL_OFFICES, { date: '2026-03-17', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2025-10-27', closesOn: '2025-11-03' }, { track: 'write_in', closesOn: '2026-01-15' }], `${FILERS} … ${FILING} … ${WRITE_IN}`),
  ],
};
