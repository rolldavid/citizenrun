// The 2021 municipal declaration of candidacy period on the Lieutenant Governor's page for
// municipal candidates (Utah Code 20A-9-203(3), June 1 to June 7 of an odd-numbered year).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DECLARATION =
  'If you are in a municipality not participating in the rank choice voting pilot project then you must declare candidacy with your municipal clerk or recorder between June 1, 2021, and June 7, 2021, by 5p.m.';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Utah Lieutenant Governor: Become a municipal candidate',
    url: 'https://vote.utah.gov/become-a-municipal-candidate/',
    retrievedOn: '2026-12-04',
    sha256: '9ab2578f89313dd0ef81b7180df38e4a1fa12c3bd6b788352256fb1405cf71a3',
  },
  contests: [],
  cases: municipalCases(
    'ut-2021-muni-declaration',
    ['town-council', 'town-mayor'],
    { date: '2021-08-10', kind: 'primary', party: null },
    { track: 'nonpartisan', opensOn: '2021-06-01', closesOn: '2021-06-07' },
    DECLARATION,
  ),
};
