// The 2024 general election of the statewide family's offices: the nomination papers of political
// bodies and minor parties, as the Department of State's 2024 Pennsylvania Election Calendar states
// them (PIPE-rules-fixtures). The year's contests are in the primary fixture of the same calendar.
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

const ELECTION = 'GENERAL ELECTION November 5';
const OPENS =
  'FEBRUARY 14: First day to circulate and FILE nomination papers nominating independent candidates of political bodies or candidates of minor political parties.';
const CLOSES =
  'AUGUST 1: Last day to circulate and FILE nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911.';

function generalCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id: `pa-statewide-2024-general-${id}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2024-02-14',
        petitionOpens: '2024-02-14',
        closesOn: '2024-08-01',
        petitionDue: '2024-08-01',
      },
    ],
    quote: `${ELECTION} … ${OPENS} … ${CLOSES}`,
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
  contests: [],
  cases: [
    generalCase('attorney-general', ATTORNEY_GENERAL),
    generalCase('auditor-general', AUDITOR_GENERAL),
    generalCase('state-treasurer', STATE_TREASURER),
    generalCase('us-senate', US_SENATE),
    generalCase('us-house', US_HOUSE),
    generalCase('state-senate', STATE_SENATE),
    generalCase('state-house', STATE_HOUSE),
  ],
};
