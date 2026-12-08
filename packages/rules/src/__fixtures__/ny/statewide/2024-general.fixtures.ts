// The 2024 November general election of the statewide family's offices: the independent
// nominating petitions, as the Erie County Board of Elections' 2024 State and Local Political
// Calendar states them (PIPE-rules-fixtures). The year's contests are in the primary fixture.
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, US_HOUSE, US_SENATE, generalCase } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const ELECTION = 'General Election- November 5';
const INDEPENDENT =
  'Apr 16 First day for signing independent nominating petitions. §6-138(4) May 21-28 Dates for filing independent nominating petitions. §6-158(9) May 31 Last day to accept or decline a nomination. §6-158(11)';

function general(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return generalCase(
    `ny-statewide-2024-general-${id}`,
    office,
    '2024-11-05',
    {
      track: 'independent',
      petitionOpens: '2024-04-16',
      opensOn: '2024-05-21',
      closesOn: '2024-05-28',
      petitionDue: '2024-05-28',
      withdrawalDeadline: '2024-05-31',
    },
    `${ELECTION} … ${INDEPENDENT}`,
  );
}

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2024 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2024%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'df82bd812664d2e4e2c97e917b871c2fa2dab61def6fea079265fb20c2ed7f31',
  },
  contests: [],
  cases: [
    general('us-senate', US_SENATE),
    general('us-house', US_HOUSE),
    general('state-senate', STATE_SENATE),
    general('state-house', STATE_HOUSE),
  ],
};
