// The 2025 municipal declaration of candidacy period as the Salt Lake County Clerk noticed it
// (Utah Code 20A-9-203(3)(d) as amended in 2025: June 1, a Sunday, moved the start to Monday,
// June 2, and the period ended on the fourth business day after it).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DECLARATION =
  'The Declaration of Candidacy filing period for qualified traditional candidates in cities and towns begins on Monday, June 2, 2025 and ends at 5:00 p.m. on Friday, June 6, 2025.';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Salt Lake County Clerk: Official Notice, 2025 Municipal General Election',
    url: 'https://www.saltlakecounty.gov/globalassets/1-site-files/clerk/elections/notices--petitions/2025/2025-general-election-notice_20250530.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'ff7669fd49f976b07d5894a971aabe43d4cc01e8e9e1511c5dc38a6e1428d84a',
  },
  contests: [],
  cases: municipalCases(
    'ut-2025-muni-declaration',
    ['town-council', 'town-mayor'],
    { date: '2025-08-12', kind: 'primary', party: null },
    { track: 'nonpartisan', opensOn: '2025-06-02', closesOn: '2025-06-06', closesTime: '17:00' },
    DECLARATION,
  ),
};
