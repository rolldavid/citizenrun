// The 2026 primary of 2026-08-18: the application for nomination's window of W.S. 22-5-209, 96 to
// 81 days before the primary (2026-05-14 to 2026-05-29), as the Secretary of State's calendar
// publishes it, for the Governor, Secretary of State, State Auditor and State Treasurer, the odd-
// numbered (group A) senators and the representatives elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { OFFICERS, senator, STATE_REPRESENTATIVE } from './offices.ts';

// Keep the newest shared source in a fixture: the pipeline discovers retrieval dates in
// *.fixtures.ts without importing the rules package's internal helpers.
export const CALENDAR_2026: RulesFixture['source'] = {
  title: 'Wyoming Secretary of State, 2025-2026 Election Calendar',
  url: 'https://sos.wyo.gov/Elections/Docs/2026/2026_Election_Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '4f9539dbe25c844ec85bce3c9555865e94571aa0ef7d1a834299638c9709a818',
};

const CONTEST = { date: '2026-08-18', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';

const OFFICES = [...OFFICERS, ['senate', senator('A')], ['house', STATE_REPRESENTATIVE]] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `wy-2026-primary-${name}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'party_primary', opensOn: '2026-05-14', closesOn: '2026-05-29' }],
    quote: QUOTE,
  })),
};
