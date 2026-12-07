// The 2024 general of the statewide family's partisan offices: a nonpartisan candidate's nomination
// paper, due on the primary's filing day, as the Office of Elections' Candidate's Manual, 2024
// Elections, states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { paperCase } from './build.ts';
import { STATE_HOUSE, STATE_SENATE_B, US_HOUSE, US_SENATE } from './offices.ts';

const NONPARTISAN =
  'Individuals not affiliated with any political party in Hawaii may run as nonpartisan candidates for any partisan office.';
const FILING =
  'Completed nomination papers must be filed by June 4, 2024, 4:30 PM, in order to become a candidate and appear on the ballot.';
const GENERAL = 'General Election November 5, 2024';
const QUOTE = `${NONPARTISAN} … ${FILING} … ${GENERAL}`;

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;
const CLOSES = '2024-06-04';

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'State of Hawaii Office of Elections, Candidate’s Manual, 2024 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/2024-Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8ab1ac717aed83979a77b4edb42f46dae8b4c77726dab05de231a06694c1fd16',
  },
  contests: [],
  cases: [
    paperCase(
      'hi-statewide-2024-general-us-senate',
      US_SENATE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2024-general-us-house',
      US_HOUSE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2024-general-state-senate',
      STATE_SENATE_B,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
    paperCase(
      'hi-statewide-2024-general-state-house',
      STATE_HOUSE,
      CONTEST,
      'independent',
      CLOSES,
      QUOTE,
    ),
  ],
};
