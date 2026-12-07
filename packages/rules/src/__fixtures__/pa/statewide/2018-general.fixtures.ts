// The 2018 general election of the statewide family's offices: the nomination papers of political
// bodies and minor parties, as the Department of State's 2018 Election Calendar states them
// (PIPE-rules-fixtures). The year's contests are in the primary fixture of the same calendar.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, LIEUTENANT_GOVERNOR, STATE_HOUSE, STATE_SENATE, US_SENATE } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const ELECTION = 'NOVEMBER 6, 2018 GENERAL ELECTION';
const OPENS =
  'First day to circulate and file nomination papers . . . . . . . . . . . . . . March 7';
const CLOSES =
  'Last day to circulate and file nomination papers . . . . . . . . . . . . . August 1';

function generalCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id: `pa-statewide-2018-general-${id}`,
    office,
    contest: { date: '2018-11-06', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2018-03-07',
        petitionOpens: '2018-03-07',
        closesOn: '2018-08-01',
        petitionDue: '2018-08-01',
      },
    ],
    quote: `${ELECTION} … ${OPENS} … ${CLOSES}`,
  };
}

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2018 Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2018%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5e2af94f0e297c9682a5e94c564621fa7733898bdd6db040fbc827aaee2d565b',
  },
  contests: [],
  cases: [
    generalCase('governor', GOVERNOR),
    generalCase('lieutenant-governor', LIEUTENANT_GOVERNOR),
    generalCase('us-senate', US_SENATE),
    generalCase('state-senate', STATE_SENATE),
    generalCase('state-house', STATE_HOUSE),
  ],
};
