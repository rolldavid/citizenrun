import type { RulesFixture } from '../../../types.ts';
import { OFFICES_2024, officeLabel } from './offices.ts';

const PRIMARY = { date: '2024-08-06', kind: 'primary', party: 'republican' } as const;
const WINDOW =
  'Filing opens on February 27, 2024 at 8:00 a.m. and closes on March 26, 2024 at 5:00 p.m. (Section 115.349, RSMo)';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Candidate Filing Information, August 6, 2024 Primary Election (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/CMSImages/ElectionCandidates/2024FilingDocuments/2024CandidateFilingInformation.pdf',
    retrievedOn: '2026-12-07',
    sha256: '89eb7069dc1e0da3d7067d0afc06426ac3d3a2355ef2ea08f5e1d336c20760d8',
  },
  contests: [],
  cases: OFFICES_2024.map((office) => ({
    id: `mo-2024-primary-${officeLabel(office)}`,
    office,
    contest: PRIMARY,
    expect: [
      { track: 'party_primary', opensOn: '2024-02-27', closesOn: '2024-03-26', closesTime: '17:00' },
    ],
    quote: WINDOW,
  })),
};
