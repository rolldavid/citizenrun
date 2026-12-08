// The 2026 November general election of the statewide family's offices: the independent
// nominating petitions, as the Erie County Board of Elections' 2026 State and Local Political
// Calendar states them (PIPE-rules-fixtures). The year's contests are in the primary fixture.
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  COMPTROLLER,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_HOUSE,
  STATE_SENATE,
  US_HOUSE,
  generalCase,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const ELECTION = 'General Election- November 3';
const INDEPENDENT =
  'Apr 14 First day for signing independent nominating petitions. §6-138(4) May 19-26 Dates for filing independent nominating petitions. §6-158(9) May 29 Last day to accept or decline a nomination. §6-158(11)';

function general(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return generalCase(
    `ny-statewide-2026-general-${id}`,
    office,
    '2026-11-03',
    {
      track: 'independent',
      petitionOpens: '2026-04-14',
      opensOn: '2026-05-19',
      closesOn: '2026-05-26',
      petitionDue: '2026-05-26',
      withdrawalDeadline: '2026-05-29',
    },
    `${ELECTION} … ${INDEPENDENT}`,
  );
}

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2026 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2026%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'c228b43cfaf7eace877c335f2721c0f2aaaf0137544d2e8db4376e1d89c1de65',
  },
  contests: [],
  cases: [
    general('governor', GOVERNOR),
    general('lieutenant-governor', LIEUTENANT_GOVERNOR),
    general('attorney-general', ATTORNEY_GENERAL),
    general('comptroller', COMPTROLLER),
    general('us-house', US_HOUSE),
    general('state-senate', STATE_SENATE),
    general('state-house', STATE_HOUSE),
  ],
};
