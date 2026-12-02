// The March 19, 2024 general primary, the last under the windows before P.A. 103-586.
import type { RulesFixture } from '../../types.ts';
import { COUNTY_OFFICES, JUDICIAL_OFFICES, STATE_BOARD_OFFICES, casesFor } from './offices.ts';

const FILING =
  "Tuesday, March 19, 2024 – Primary Election … Monday, November 27 – Monday, December 4: Petition filing period for established political party candidates.";
const WRITE_IN =
  "Thursday, January 18: Last day to file a notarized declaration of intent to be a write-in candidate.";
const FILERS =
  "Federal, State and Judicial candidates file with the Illinois State Board of Elections. Candidates for Countywide offices, County Commissioner, the Metropolitan Water Reclamation District, the Board of Review and Ward Committeeperson for the City of Chicago, file with the Cook County Clerk’s office.";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: Tuesday, March 19, 2024 – Primary Election, Important Dates & Signature Requirements",
    url: "https://www.cookcountyclerkil.gov/sites/default/files/pdfs/March%202024%20Important%20Dates%20Handout%20&%20Signature%20Requirements.pdf",
    retrievedOn: '2026-12-01',
    sha256: '3cecc73688534f2fd83d26ac89c66689b6744cece71e263ffe2ed36eb9e6b62c',
  },
  contests: [],
  cases: [
    ...casesFor('il-2024-primary', STATE_BOARD_OFFICES, { date: '2024-03-19', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2023-11-27', closesOn: '2023-12-04' }, { track: 'write_in', closesOn: '2024-01-18' }], `${FILERS} … ${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2024-primary', COUNTY_OFFICES, { date: '2024-03-19', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2023-11-27', closesOn: '2023-12-04' }, { track: 'write_in', closesOn: '2024-01-18' }], `${FILERS} … ${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2024-primary', JUDICIAL_OFFICES, { date: '2024-03-19', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2023-11-27', closesOn: '2023-12-04' }, { track: 'write_in', closesOn: '2024-01-18' }], `${FILERS} … ${FILING} … ${WRITE_IN}`),
  ],
};
