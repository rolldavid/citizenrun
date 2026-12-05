// The 2024 judicial elections, as the Secretary of State's 2024 Candidate Qualifying Guide publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SUPREME_FIRST } from './offices.ts';

const GENERAL = 'General/Special Election Day ........................................................... Tuesday, November 5, 2024';
const RUNOFF = 'General/Special Runoff Election Day ............................................. Tuesday, November 26, 2024';
const JUDICIAL = 'Judicial Candidates (Supreme Court-District 1, Place 3; District 2, Place 2; District 3, Places 1 & 2) (Court of Appeals-District 2, Place 2; District 3, Place 1; and District 5, Place 2)';
const BEGINS = 'Qualifying Period Begins .............................................................Tuesday, January 2, 2024';
const ENDS = 'Qualifying Period Ends ........................................... 5:00 p.m., Thursday, February 1, 2024';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, 2024 Candidate Qualifying Guide',
    url: 'https://www.sos.ms.gov/content/documents/elections/2024%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: '9ec108a3f4067fe799af7ae40c4f256d38ecc66df9010c3c450eb91f7022dab5',
  },
  contests: [
    {
      id: 'ms-2024-supreme-contests',
      office: SUPREME_FIRST,
      year: 2024,
      expect: [
        { date: '2024-11-05', kind: 'general', party: null },
        { date: '2024-11-26', kind: 'general_runoff', party: null },
      ],
      quote: `${JUDICIAL} … ${GENERAL} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ms-2024-general-supreme',
      office: SUPREME_FIRST,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-01-02', closesOn: '2024-02-01', closesTime: '17:00' }],
      quote: `${JUDICIAL} … ${BEGINS} … ${ENDS} … ${GENERAL}`,
    },
  ],
};
