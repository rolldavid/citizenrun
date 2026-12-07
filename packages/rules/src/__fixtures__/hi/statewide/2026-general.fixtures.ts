// The 2026 general of the statewide family's partisan offices: a nonpartisan candidate's nomination
// paper, due on the primary's filing day, as the Office of Elections' Candidate's Manual, 2026
// Elections, states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { paperCase } from './build.ts';
import { GOVERNOR, LIEUTENANT_GOVERNOR, STATE_HOUSE, STATE_SENATE_A, US_HOUSE } from './offices.ts';

const NONPARTISAN =
  'Individuals not affiliated with any political party in Hawaii may run as nonpartisan candidates for any partisan office.';
const FILING = 'The deadline to file your nomination paper is June 2, 2026, 4:30 PM.';
const GENERAL = 'Tue | Nov 3, 2026 GENERAL ELECTION';
const QUOTE = `${NONPARTISAN} … ${FILING} … ${GENERAL}`;

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;
const CLOSES = '2026-06-02';

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'State of Hawaii Office of Elections, Candidate’s Manual, 2026 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/2026-Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '30c4af1451509b38e05e6e26863e86b30d3df292f4f2a9d2a83e0309fdca3345',
  },
  contests: [],
  cases: [
    paperCase(
      'hi-statewide-2026-general-governor',
      GOVERNOR,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2026-general-lieutenant-governor',
      LIEUTENANT_GOVERNOR,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2026-general-us-house',
      US_HOUSE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2026-general-state-senate',
      STATE_SENATE_A,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2026-general-state-house',
      STATE_HOUSE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
  ],
};
