// The 2019 municipal declaration of candidacy period as the Salt Lake County Clerk noticed it for
// the metro township councils, which filed under the same section (Utah Code 20A-9-203(3)): June 1,
// 2019 was a Saturday, so the period began on Monday, June 3 (20A-1-104(3)(b)(ii)).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DECLARATION =
  'from 8:00 am to 5:00 pm beginning Monday, June 3, 2019 through Friday, June 7, 2019.';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Salt Lake County Clerk: Official Notice, 2019 Metro Township Council Elections',
    url: 'https://www.saltlakecounty.gov/globalassets/1-site-files/clerk/elections/notices--petitions/2019/2019-metro-township-candidate-filing-notice.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'b6c487517cb2dce64d472cbdedb261e45cd3e4feffb6ec9145f7f79b7613be9f',
  },
  contests: [],
  cases: municipalCases(
    'ut-2019-muni-declaration',
    ['town-council'],
    { date: '2019-08-13', kind: 'primary', party: null },
    { track: 'nonpartisan', opensOn: '2019-06-03', closesOn: '2019-06-07' },
    DECLARATION,
  ),
};
