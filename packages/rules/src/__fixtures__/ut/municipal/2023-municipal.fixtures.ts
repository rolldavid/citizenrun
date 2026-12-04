// The 2023 municipal declaration of candidacy period as the Salt Lake County Clerk noticed it
// (Utah Code 20A-9-203(3)). H.B. 2001 (2023 Second Special Session) later moved that year's
// municipal primary to September 5, 2023; the period was already over.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DECLARATION =
  'The Declaration of Candidacy filing period for qualified candidates begins on Thursday June 1, 2023, and ends at 5:00 p.m. Wednesday, June 7, 2023.';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Salt Lake County Clerk: Official Notice, 2023 General Election',
    url: 'https://www.saltlakecounty.gov/globalassets/1-site-files/clerk/elections/notices--petitions/2023/2023-general-election-notice_20230210.pdf',
    retrievedOn: '2026-12-04',
    sha256: '77ea212268f7b65cf38db3c6ddb1278d11ffc91236c9ef98b5a8a3aea405e773',
  },
  contests: [],
  cases: municipalCases(
    'ut-2023-muni-declaration',
    ['town-council'],
    { date: '2023-09-05', kind: 'primary', party: null },
    { track: 'nonpartisan', opensOn: '2023-06-01', closesOn: '2023-06-07' },
    DECLARATION,
  ),
};
