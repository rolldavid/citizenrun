import type { RulesFixture } from '../../../types.ts';
import { OFFICES_MIDTERM, officeLabel } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const INDEPENDENT =
  'The deadline for submitting petitions for independent candidate nominations for the November 3, 2026 General Election is July 27, 2026 by 5:00 p.m. (115.329 RSMo.).';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Independent Candidate Information, 2026 General Election (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/CMSImages/ElectionCandidates/2026FilingDocuments/2026IndependentCandidateInformation.pdf',
    retrievedOn: '2026-12-07',
    sha256: '69a596804d353866fa2afd8d976ef4c9c224baab67d556b857dd2f074bc80b08',
  },
  contests: [],
  cases: OFFICES_MIDTERM.map((office) => ({
    id: `mo-2026-general-${officeLabel(office)}-independent`,
    office,
    contest: GENERAL,
    expect: [
      { track: 'independent', closesOn: '2026-07-27', petitionDue: '2026-07-27', closesTime: '17:00' },
    ],
    quote: INDEPENDENT,
  })),
};
