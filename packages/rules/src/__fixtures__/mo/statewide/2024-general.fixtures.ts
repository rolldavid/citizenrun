import type { RulesFixture } from '../../../types.ts';
import { OFFICES_2024, officeLabel } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const INDEPENDENT =
  'The deadline for submitting petitions for independent candidate nominations for the November 5, 2024 General Election is July 29, 2024 by 5:00 p.m. (115.329 RSMo.).';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Independent Candidate Information, 2024 General Election (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/CMSImages/ElectionCandidates/2024FilingDocuments/2024IndependentCandidateInformation.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'e93712326fc4ac8846f1eaf184d0ada0ee39a0f19b281f9522998fb515c18cd9',
  },
  contests: [],
  cases: OFFICES_2024.map((office) => ({
    id: `mo-2024-general-${officeLabel(office)}-independent`,
    office,
    contest: GENERAL,
    expect: [
      { track: 'independent', closesOn: '2024-07-29', petitionDue: '2024-07-29', closesTime: '17:00' },
    ],
    quote: INDEPENDENT,
  })),
};
