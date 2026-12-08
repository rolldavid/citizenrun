// The 2022 June primary of the statewide family's offices, as the Erie County Board of Elections'
// 2022 State and Local Political Calendar states it (PIPE-rules-fixtures). A later court order
// moved that year's congressional and State Senate primaries and petitions, so those offices have
// no case here; the offices below kept these dates.
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  COMPTROLLER,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_HOUSE,
  US_SENATE,
  contestsOf,
  primaryCase,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DAYS = 'Primary Election- June 28 General Election- November 8';
const DESIGNATING =
  'Mar. 1 First day for signing designating petitions. §6-134(4) Apr. 4-7 Dates for filing designating petitions. §6-158(1) … Apr. 11 Last day to accept or decline a designation. §6-158(2)';
const OTB =
  'Mar. 22 First day for signing OTB petitions. §6-164 Apr. 14 Last day to file OTB petitions. §6-158(4)';

const PRIMARY = '2022-06-28';
const GENERAL = '2022-11-08';

function primary(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return primaryCase(
    `ny-statewide-2022-primary-${id}`,
    office,
    PRIMARY,
    party,
    {
      track: 'party_primary',
      petitionOpens: '2022-03-01',
      opensOn: '2022-04-04',
      closesOn: '2022-04-07',
      petitionDue: '2022-04-07',
      withdrawalDeadline: '2022-04-11',
    },
    {
      track: 'write_in',
      petitionOpens: '2022-03-22',
      closesOn: '2022-04-14',
      petitionDue: '2022-04-14',
    },
    `${DAYS} … ${DESIGNATING} … ${OTB}`,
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
  contests: [
    contestsOf('ny-statewide-2022-governor-contests', GOVERNOR, PRIMARY, GENERAL, DAYS),
    contestsOf('ny-statewide-2022-state-house-contests', STATE_HOUSE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    primary('governor', GOVERNOR, 'republican'),
    primary('lieutenant-governor', LIEUTENANT_GOVERNOR, 'democratic'),
    primary('attorney-general', ATTORNEY_GENERAL, 'democratic'),
    primary('comptroller', COMPTROLLER, 'republican'),
    primary('us-senate', US_SENATE, 'democratic'),
    primary('state-house', STATE_HOUSE, 'conservative'),
  ],
};
