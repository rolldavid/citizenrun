// The 2024 election of the chief justice, as the candidate filing and reporting calendar Yellowstone County's election office publishes gives its dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CHIEF_JUSTICE } from './offices.ts';

const FILING = 'Filing opens on 1/11/2024 at 8:00 a.m. and closes on 3/11/2024 at 5:00 p.m.';
const ELECTIONS = 'June 4, 2024 PRIMARY ELECTION 13-1-107 MCA … November 5, 2024 GENERAL ELECTION';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Yellowstone County Elections, Montana Candidate filing and reporting calendar (2024)',
    url: 'https://www.yellowstonecountymt.gov/elections/information/Montana_Candidate_filing_and_reporting_calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '77d30784d46d720ff00177414fc5e20b8b767d63cfa82a758cd032dd96ae9f57',
  },
  contests: [
    {
      id: 'mt-2024-chief-justice',
      office: CHIEF_JUSTICE,
      year: 2024,
      expect: [
        { date: '2024-06-04', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'mt-2024-chief-justice-filing',
      office: CHIEF_JUSTICE,
      contest: { date: '2024-06-04', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-11',
          closesOn: '2024-03-11',
          closesTime: '17:00',
        },
      ],
      quote: `Filing for Office occurs - Statewide, State District, County 1/11/24 – 3/11/24. ${FILING}`,
    },
  ],
};
