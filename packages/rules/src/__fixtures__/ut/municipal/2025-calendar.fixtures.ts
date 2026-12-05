// The 2025 write-in declaration deadline on the Lieutenant Governor's 2025 election calendar: the
// calendar's August page puts the quoted note in the cell of Friday, August 29, the last business
// day at least 65 calendar days before the November 4, 2025 municipal general election (Utah Code
// 20A-9-601(1)(a) as amended in 2025; 65 days before is Sunday, August 31).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const WRITE_IN =
  'Last day for a write-in candidate to declare candidacy with the election officer by 5 PM MST';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Utah Lieutenant Governor: 2025 Utah Election Calendar for Voters & Candidates',
    url: 'https://vote.utah.gov/wp-content/uploads/2025/05/2025-Utah-Election-Calendar-Voters-Candidates.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'c91da28c09ff6d5a820e0f8b57f93fce014f9b8fd1ec2d4e80f531b8bc035318',
  },
  contests: [],
  cases: municipalCases(
    'ut-2025-muni-write-in',
    ['town-council', 'town-mayor'],
    { date: '2025-11-04', kind: 'general', party: null },
    { track: 'write_in', closesOn: '2025-08-29', closesTime: '17:00' },
    WRITE_IN,
  ),
};
