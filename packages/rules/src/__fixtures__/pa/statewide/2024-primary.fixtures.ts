// The 2024 general primary of the statewide family's offices, as the Department of State's 2024
// Pennsylvania Election Calendar states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  AUDITOR_GENERAL,
  STATE_HOUSE,
  STATE_SENATE,
  STATE_TREASURER,
  US_HOUSE,
  US_SENATE,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DAYS = 'GENERAL PRIMARY April 23 … GENERAL ELECTION November 5';
const OPENS = 'JANUARY 23: First day to circulate and FILE nomination petitions.';
const CLOSES =
  'FEBRUARY 13: Last day to circulate and FILE nomination petitions. Petitions must be received no later than 5:00 PM in the office of the SECRETARY OF THE COMMONWEALTH';
const WITHDRAW =
  'FEBRUARY 28: Last day for candidates who filed nomination petitions to withdraw by 5:00 PM.';

function contests(id: string, office: FixtureOffice): RulesFixture['contests'][number] {
  return {
    id: `pa-statewide-2024-${id}-contests`,
    office,
    year: 2024,
    expect: [
      { date: '2024-04-23', kind: 'primary', party: 'democratic' },
      { date: '2024-04-23', kind: 'primary', party: 'republican' },
      { date: '2024-11-05', kind: 'general', party: null },
    ],
    quote: DAYS,
  };
}

function primaryCase(id: string, office: FixtureOffice, party: string): RulesFixture['cases'][number] {
  return {
    id: `pa-statewide-2024-primary-${id}`,
    office,
    contest: { date: '2024-04-23', kind: 'primary', party },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-01-23',
        petitionOpens: '2024-01-23',
        closesOn: '2024-02-13',
        petitionDue: '2024-02-13',
        closesTime: '17:00',
        withdrawalDeadline: '2024-02-28',
      },
    ],
    quote: `${OPENS} … ${CLOSES} … ${WITHDRAW}`,
  };
}

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2024 Pennsylvania Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2024/2024%20Pennsylvania%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ce87482551d72dd7f42be2e744acfde23125146208c0c5f59d55b14b71c8c106',
  },
  contests: [
    contests('attorney-general', ATTORNEY_GENERAL),
    contests('us-senate', US_SENATE),
    contests('state-house', STATE_HOUSE),
  ],
  cases: [
    primaryCase('attorney-general', ATTORNEY_GENERAL, 'democratic'),
    primaryCase('auditor-general', AUDITOR_GENERAL, 'republican'),
    primaryCase('state-treasurer', STATE_TREASURER, 'democratic'),
    primaryCase('us-senate', US_SENATE, 'republican'),
    primaryCase('us-house', US_HOUSE, 'democratic'),
    primaryCase('state-senate', STATE_SENATE, 'republican'),
    primaryCase('state-house', STATE_HOUSE, 'democratic'),
  ],
};
