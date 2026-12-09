// The 2022 November general election of the statewide family's offices: the independent
// nominating petitions, as the Erie County Board of Elections' 2022 State and Local Political
// Calendar states them (PIPE-rules-fixtures). The year's contests are in the primary fixture; the
// congressional and State Senate offices have no case (a court order moved their dates).
import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, GOVERNOR, STATE_HOUSE, US_SENATE, generalCase } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const ELECTION = 'General Election- November 8';
const INDEPENDENT =
  'Apr. 19 First day for signing independent nominating petitions. §6-138(4) May 24-31 Dates for filing independent nominating petitions. §6-158(9) June 3 Last day to accept or decline a nomination. §6-158(11)';

function general(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return generalCase(
    `ny-statewide-2022-general-${id}`,
    office,
    '2022-11-08',
    {
      track: 'independent',
      petitionOpens: '2022-04-19',
      opensOn: '2022-05-24',
      closesOn: '2022-05-31',
      petitionDue: '2022-05-31',
      withdrawalDeadline: '2022-06-03',
    },
    `${ELECTION} … ${INDEPENDENT}`,
  );
}

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2022 State and Local Political Calendar',
    url: 'https://www.elections.erie.gov/pdfs/2022%20Political%20Calendarnewa.pdf',
    retrievedOn: '2026-12-07',
    sha256: '2fa23f2f938035a699da2f2bae0d01d394de929cee1acfdb6b2151fe9344c0f8',
  },
  contests: [],
  cases: [
    general('governor', GOVERNOR),
    general('attorney-general', ATTORNEY_GENERAL),
    general('us-senate', US_SENATE),
    general('state-house', STATE_HOUSE),
  ],
};
