import type { RulesFixture } from '../../../types.ts';
import { OFFICES_MIDTERM, officeLabel } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const WRITE_IN =
  'The deadline for submitting a write-in candidate declaration of intent is October 23, 2026 by 5:00 p.m. (second Friday before the November 3, 2026 election).';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title:
      'Write-In Candidate Information for November 3, 2026 General Election (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/CMSImages/ElectionCandidates/2026FilingDocuments/2026Write-InCandidateInformation.pdf',
    retrievedOn: '2026-12-07',
    sha256: '62a4f4ad32b92a06d5cf8ffc378f7e352749ebce2295f93acf3b0d9da855edf6',
  },
  contests: [],
  cases: OFFICES_MIDTERM.map((office) => ({
    id: `mo-2026-general-${officeLabel(office)}-write-in`,
    office,
    contest: GENERAL,
    expect: [{ track: 'write_in', closesOn: '2026-10-23', closesTime: '17:00' }],
    quote: WRITE_IN,
  })),
};
