// The 2026 primary and general election of the statewide family's offices, as the State Board of
// Elections' 2026 Political Calendar states them (PIPE-rules-fixtures). The designating petitions
// follow the 2026 period of Election Law §§ 6-134(4-a) and 6-158(1-a).
import type { RulesFixture } from '../../../types.ts';
import { SB_2026, STATE_BOARD_2026 } from '../state-board-calendars.ts';
import {
  ATTORNEY_GENERAL,
  COMPTROLLER,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_HOUSE,
  STATE_SENATE,
  US_HOUSE,
  contestsOf,
  generalCase,
  primaryCase,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PRIMARY = '2026-06-23';
const GENERAL = '2026-11-03';

function primary(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return primaryCase(
    `ny-statewide-2026-state-board-primary-${id}`,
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
    `${SB_2026.elections} … ${SB_2026.designating} … ${SB_2026.declined} … ${SB_2026.otb}`,
  );
}

function general(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return generalCase(
    `ny-statewide-2026-state-board-general-${id}`,
    office,
    GENERAL,
    {
      track: 'independent',
      petitionOpens: '2026-04-14',
      opensOn: '2026-05-19',
      closesOn: '2026-05-26',
      petitionDue: '2026-05-26',
      withdrawalDeadline: '2026-05-29',
    },
    `${SB_2026.general} … ${SB_2026.independent}`,
  );
}

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2026,
  contests: [
    contestsOf('ny-statewide-2026-state-board-governor-contests', GOVERNOR, PRIMARY, GENERAL, SB_2026.elections),
    contestsOf('ny-statewide-2026-state-board-us-house-contests', US_HOUSE, PRIMARY, GENERAL, SB_2026.elections),
  ],
  cases: [
    primary('governor', GOVERNOR, 'republican'),
    primary('lieutenant-governor', LIEUTENANT_GOVERNOR, 'democratic'),
    primary('attorney-general', ATTORNEY_GENERAL, 'working_families'),
    primary('comptroller', COMPTROLLER, 'conservative'),
    primary('us-house', US_HOUSE, 'democratic'),
    primary('state-senate', STATE_SENATE, 'republican'),
    general('governor', GOVERNOR),
    general('us-house', US_HOUSE),
    general('state-senate', STATE_SENATE),
    general('state-house', STATE_HOUSE),
  ],
};
