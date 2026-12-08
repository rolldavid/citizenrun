import type { RulesFixture } from '../../../types.ts';
import { OFFICES_MIDTERM, officeLabel } from './offices.ts';

const PRIMARY = { date: '2026-08-04', kind: 'primary', party: 'democratic' } as const;
const WINDOW =
  'Filing opens on February 24, 2026 at 8:00 a.m. and closes on March 31, 2026 at 5:00 p.m. (Section 115.349, RSMo)';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Candidate Filing Information, August 4, 2026 Primary Election (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/CMSImages/ElectionCandidates/2026FilingDocuments/2026CandidateFilingInformation.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5c230373331ab38a08d3db0ffa359d89ec5667987cffbc61a601bb2ca84d5c44',
  },
  contests: [],
  cases: OFFICES_MIDTERM.map((office) => ({
    id: `mo-2026-primary-${officeLabel(office)}`,
    office,
    contest: PRIMARY,
    expect: [
      { track: 'party_primary', opensOn: '2026-02-24', closesOn: '2026-03-31', closesTime: '17:00' },
    ],
    quote: WINDOW,
  })),
};
