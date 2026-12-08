// The 2024 primary and general election of the statewide family's offices, as the State Board of
// Elections' 2024 Political Calendar states them (PIPE-rules-fixtures): the designating,
// opportunity-to-ballot and independent petitions, and the first day to sign a designating petition
// for Member of Congress that L. 2024, ch. 93 moved to February 29.
import type { RulesFixture } from '../../../types.ts';
import { SB_2024, STATE_BOARD_2024 } from '../state-board-calendars.ts';
import {
  STATE_HOUSE,
  STATE_SENATE,
  US_HOUSE,
  US_SENATE,
  contestsOf,
  generalCase,
  primaryCase,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PRIMARY = '2024-06-25';
const GENERAL = '2024-11-05';

function primary(
  id: string,
  office: FixtureOffice,
  party: string,
  petitionOpens = '2024-02-27',
  signing: string = SB_2024.designating,
): RulesFixture['cases'][number] {
  return primaryCase(
    `ny-statewide-2024-state-board-primary-${id}`,
    office,
    PRIMARY,
    party,
    {
      track: 'party_primary',
      petitionOpens,
      opensOn: '2024-04-01',
      closesOn: '2024-04-04',
      petitionDue: '2024-04-04',
      withdrawalDeadline: '2024-04-08',
    },
    {
      track: 'write_in',
      petitionOpens: '2024-03-19',
      closesOn: '2024-04-11',
      petitionDue: '2024-04-11',
    },
    `${SB_2024.elections} … ${signing} … ${SB_2024.otb}`,
  );
}

function general(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return generalCase(
    `ny-statewide-2024-state-board-general-${id}`,
    office,
    GENERAL,
    {
      track: 'independent',
      petitionOpens: '2024-04-16',
      opensOn: '2024-05-21',
      closesOn: '2024-05-28',
      petitionDue: '2024-05-28',
      withdrawalDeadline: '2024-05-31',
    },
    `${SB_2024.general} … ${SB_2024.independent}`,
  );
}

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2024,
  contests: [
    contestsOf('ny-statewide-2024-state-board-us-house-contests', US_HOUSE, PRIMARY, GENERAL, SB_2024.elections),
    contestsOf('ny-statewide-2024-state-board-state-house-contests', STATE_HOUSE, PRIMARY, GENERAL, SB_2024.elections),
  ],
  cases: [
    primary('us-senate', US_SENATE, 'republican'),
    primary(
      'us-house',
      US_HOUSE,
      'democratic',
      '2024-02-29',
      `${SB_2024.designating} … ${SB_2024.congress}`,
    ),
    primary('state-senate', STATE_SENATE, 'working_families'),
    primary('state-house', STATE_HOUSE, 'conservative'),
    general('us-senate', US_SENATE),
    general('us-house', US_HOUSE),
    general('state-senate', STATE_SENATE),
    general('state-house', STATE_HOUSE),
  ],
};
