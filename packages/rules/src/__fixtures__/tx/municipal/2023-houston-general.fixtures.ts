// The City of Houston's general election of 7 November 2023, from the City Secretary's official
// results of the joint general and special elections: the mayor, the controller and every council
// seat were on the ballot.
import type { RulesFixture } from '../../../types.ts';
import { generals } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title:
      'City of Houston, Office of the City Secretary, Official Results, November 2023 Joint General and Special Elections',
    url: 'https://houstontx.gov/sites/default/files/migrated/citysec/elections/110723.pdf',
    retrievedOn: '2026-12-09',
    sha256: '0fb78415af2dc4c7d822a2c39ec3be381244f0ceabe17fefd61cf8b09bf5ba53',
  },
  contests: generals(
    2023,
    '2023-11-07',
    ['houstonMayor', 'houstonController', 'houstonCouncilDistrict', 'houstonCouncilAtLarge'],
    'City of Houston, Mayor - Vote for none or one … Harris County, Texas Joint General and Special Elections 11/7/2023',
  ),
  cases: [],
};
