// The 2026 general election of the statewide family's offices: the nomination papers of political
// bodies and minor parties, as the Department of State's 2026 General Election Calendar states them
// (PIPE-rules-fixtures). August 1, 2026 is a Saturday, and the calendar moves the last day to Monday
// August 3. The year's contests are in the primary fixture of the same calendar.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, LIEUTENANT_GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const ELECTION = 'Tuesday, November 3, 2026 General Election General Election.';
const OPENS =
  'Wednesday, March 11, 2026 Start of Circulation Period for Nomination Papers First day to circulate and file nomination papers nominating independent candidates of political bodies or candidates of minor political parties.';
const CLOSES =
  'Monday, August 3, 2026 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911.';
const MOVED = '(Due to August 1 being a Saturday, deadline moves to August 3.)';

function generalCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id: `pa-statewide-2026-general-${id}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2026-03-11',
        petitionOpens: '2026-03-11',
        closesOn: '2026-08-03',
        petitionDue: '2026-08-03',
      },
    ],
    quote: `${ELECTION} … ${OPENS} … ${CLOSES} … ${MOVED}`,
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
  contests: [],
  cases: [
    generalCase('governor', GOVERNOR),
    generalCase('lieutenant-governor', LIEUTENANT_GOVERNOR),
    generalCase('us-house', US_HOUSE),
    generalCase('state-senate', STATE_SENATE),
    generalCase('state-house', STATE_HOUSE),
  ],
};
