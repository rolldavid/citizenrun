import type { RulesFixture } from '../../../types.ts';
import { OFFICES_2024, officeLabel } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const WRITE_IN =
  'The deadline for submitting a write-in candidate declaration of intent is October 25, 2024 by 5:00 p.m. (second Friday before the November 5, 2024 election).';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title:
      'Write-In Candidate Information for November 5, 2024 General Election (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/CMSImages/ElectionCandidates/2024FilingDocuments/2024Write-InCandidateInformation.pdf',
    retrievedOn: '2026-12-07',
    sha256: '84ea40b5fc1462845eed5699f8e4e9bc19d9538a68af9d1af81fcef853dab752',
  },
  contests: [],
  cases: OFFICES_2024.map((office) => ({
    id: `mo-2024-general-${officeLabel(office)}-write-in`,
    office,
    contest: GENERAL,
    expect: [{ track: 'write_in', closesOn: '2024-10-25', closesTime: '17:00' }],
    quote: WRITE_IN,
  })),
};
