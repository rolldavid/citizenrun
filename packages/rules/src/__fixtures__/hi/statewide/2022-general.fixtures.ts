// The 2022 general of the statewide family's partisan offices: a nonpartisan candidate's nomination
// paper, due on the primary's filing day, as the Office of Elections' Candidate's Manual, 2022
// Elections, states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { paperCase } from './build.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_HOUSE,
  STATE_SENATE_A,
  US_HOUSE,
  US_SENATE,
} from './offices.ts';

const NONPARTISAN =
  'Individuals not affiliated with any political party in Hawaii may run as nonpartisan candidates for any partisan office.';
const FILING =
  'Completed nomination papers must be filed by June 7, 2022, 4:30 PM, in order to become a candidate and appear on the ballot.';
const GENERAL = 'GENERAL ELECTiON noVEMBER 8, 2022';
const QUOTE = `${NONPARTISAN} … ${FILING} … ${GENERAL}`;

const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;
const CLOSES = '2022-06-07';

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'State of Hawaii Office of Elections, Candidate’s Manual, 2022 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '074c08771d136ec064d646e0fe4800f5ac80a9095394b5869137d62988e8f3da',
  },
  contests: [],
  cases: [
    paperCase(
      'hi-statewide-2022-general-governor',
      GOVERNOR,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2022-general-lieutenant-governor',
      LIEUTENANT_GOVERNOR,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2022-general-us-senate',
      US_SENATE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2022-general-us-house',
      US_HOUSE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2022-general-state-senate',
      STATE_SENATE_A,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2022-general-state-house',
      STATE_HOUSE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
  ],
};
