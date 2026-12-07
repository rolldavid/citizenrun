import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  SECRETARY_OF_STATE,
  STATE_AUDITOR,
  STATE_REPRESENTATIVE,
  commissioner,
  senator,
} from './offices.ts';

// The Commissioner of Political Practices' 2024 candidate filing notice, as Yellowstone County's
// election office publishes it. The 2024 primary was June 4: 145 days before it is January 11, and
// 85 days before it March 11 (13-10-201 (7) as the 2023 Code prints it).
const PRIMARY = { date: '2024-06-04', kind: 'primary', party: 'democratic' } as const;
const WINDOW = 'Filing opens on 1/11/2024 at 8:00 a.m. and closes on 3/11/2024 at 5:00 p.m.';

const OFFICES = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['state-auditor', STATE_AUDITOR],
  ['commissioner-district-2', commissioner(2)],
  ['senate', senator('A')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Info on Montana 2024 Candidate filing and COPP filings',
    url: 'https://www.yellowstonecountymt.gov/elections/information/Montana_Candidate_filing_and_reporting_calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '77d30784d46d720ff00177414fc5e20b8b767d63cfa82a758cd032dd96ae9f57',
  },
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2024-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-01-11',
        closesOn: '2024-03-11',
        closesTime: '17:00',
      },
    ],
    quote: WINDOW,
  })),
};
