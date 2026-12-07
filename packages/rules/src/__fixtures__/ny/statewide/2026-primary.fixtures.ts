// The 2026 June primary of the statewide family's offices, as the Erie County Board of Elections'
// 2026 State and Local Political Calendar states it (PIPE-rules-fixtures). The designating
// petitions follow the 2026 period of Election Law §§ 6-134(4-a) and 6-158(1-a).
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  COMPTROLLER,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_HOUSE,
  STATE_SENATE,
  US_HOUSE,
  contestsOf,
  primaryCase,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DAYS = 'Primary Election- June 23 General Election- November 3';
const DESIGNATING =
  'Feb 24 First day for signing designating petitions. §6-134(4) Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1) … Apr 10 Last day to accept or decline a designation. §6-158(2)';
const OTB =
  'Mar 21 First day for signing OTB petitions. §6-164 Apr 9 Last day to file OTB petitions. §6-158(4)';

const PRIMARY = '2026-06-23';
const GENERAL = '2026-11-03';

function primary(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return primaryCase(
    `ny-statewide-2026-primary-${id}`,
    office,
    PRIMARY,
    party,
    {
      track: 'party_primary',
      petitionOpens: '2026-02-24',
      opensOn: '2026-03-30',
      closesOn: '2026-04-06',
      petitionDue: '2026-04-06',
      withdrawalDeadline: '2026-04-10',
    },
    {
      track: 'write_in',
      petitionOpens: '2026-03-21',
      closesOn: '2026-04-09',
      petitionDue: '2026-04-09',
    },
    `${DAYS} … ${DESIGNATING} … ${OTB}`,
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
  contests: [
    contestsOf('ny-statewide-2026-governor-contests', GOVERNOR, PRIMARY, GENERAL, DAYS),
    contestsOf('ny-statewide-2026-state-house-contests', STATE_HOUSE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    primary('governor', GOVERNOR, 'democratic'),
    primary('lieutenant-governor', LIEUTENANT_GOVERNOR, 'republican'),
    primary('attorney-general', ATTORNEY_GENERAL, 'conservative'),
    primary('comptroller', COMPTROLLER, 'working_families'),
    primary('us-house', US_HOUSE, 'republican'),
    primary('state-senate', STATE_SENATE, 'democratic'),
    primary('state-house', STATE_HOUSE, 'democratic'),
  ],
};
