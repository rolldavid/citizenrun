// The 2026 general primary of the statewide family's offices, as the Department of State's 2026
// General Election Calendar states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, LIEUTENANT_GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DAYS =
  'Tuesday, May 19, 2026 General Primary General Primary. … Tuesday, November 3, 2026 General Election General Election.';
const OPENS =
  'Tuesday, February 17, 2026 Start of Circulation Period for Nomination Petitions First day to circulate and file nomination petitions.';
const CLOSES =
  'Tuesday, March 10, 2026 End of Circulation Period for and Deadline to File Nomination Petitions Last day to circulate and file nomination petitions. Petitions must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth';
const WITHDRAW =
  'Wednesday, March 25, 2026 Deadline to Withdraw – Nomination Petitions Last day for candidates who have filed nomination petitions for the primary election to withdraw. Withdrawals must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth';

function contests(id: string, office: FixtureOffice): RulesFixture['contests'][number] {
  return {
    id: `pa-statewide-2026-${id}-contests`,
    office,
    year: 2026,
    expect: [
      { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      { date: '2026-05-19', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ],
    quote: DAYS,
  };
}

function primaryCase(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return {
    id: `pa-statewide-2026-primary-${id}`,
    office,
    contest: { date: '2026-05-19', kind: 'primary', party },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-02-17',
        petitionOpens: '2026-02-17',
        closesOn: '2026-03-10',
        petitionDue: '2026-03-10',
        closesTime: '17:00',
        withdrawalDeadline: '2026-03-25',
      },
    ],
    quote: `${OPENS} … ${CLOSES} … ${WITHDRAW}`,
  };
}

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2026 General Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2026/2026-general-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '338f1b949be336251ec9ebd5c9aace1d57a68fecb78185121ba2172d6e9b8b25',
  },
  contests: [
    contests('governor', GOVERNOR),
    contests('lieutenant-governor', LIEUTENANT_GOVERNOR),
    contests('state-senate', STATE_SENATE),
  ],
  cases: [
    primaryCase('governor', GOVERNOR, 'democratic'),
    primaryCase('lieutenant-governor', LIEUTENANT_GOVERNOR, 'republican'),
    primaryCase('us-house', US_HOUSE, 'republican'),
    primaryCase('state-senate', STATE_SENATE, 'democratic'),
    primaryCase('state-house', STATE_HOUSE, 'republican'),
  ],
};
