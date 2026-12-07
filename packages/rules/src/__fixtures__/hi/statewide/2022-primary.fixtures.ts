// The 2022 primary of the statewide family's offices, as the Office of Elections' Candidate's
// Manual, 2022 Elections, states it (PIPE-rules-fixtures). The manual sets its date headings in
// small capitals, which its text layer stores in mixed case; the quotes keep the text layer's
// letters.
import type { RulesFixture } from '../../../types.ts';
import { nonpartisanContest, paperCase, partisanContest } from './build.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  OHA_MAUI,
  STATE_HOUSE,
  STATE_SENATE_A,
  STATE_SENATE_B,
  US_HOUSE,
  US_SENATE,
} from './offices.ts';

const PARTIES =
  'Currently, the Aloha Aina, Constitution, Democratic, Green, Libertarian, and Republican parties are qualified in Hawaii.';
const PRIMARY = 'PRiMARY ELECTiON aUGUst 13, 2022';
const GENERAL = 'GENERAL ELECTiON noVEMBER 8, 2022';
const FILING =
  'Completed nomination papers must be filed by June 7, 2022, 4:30 PM, in order to become a candidate and appear on the ballot.';
const SENATE =
  'All 25 State Senate seats are up for election in 2022 due to redistricting by the 2021 Reapportionment Commission.';
const OHA =
  'If a candidate receives a majority of the votes cast, excluding blank and overvotes, at the Primary Election, the candidate is deemed elected.';

const DATES = {
  primary: '2022-08-13',
  general: '2022-11-08',
  parties: ['aloha_aina', 'constitution', 'democratic', 'green', 'libertarian', 'republican'],
} as const;
const CLOSES = '2022-06-07';
const primary = (party: string) => ({ date: DATES.primary, kind: 'primary' as const, party });

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'State of Hawaii Office of Elections, Candidate’s Manual, 2022 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '074c08771d136ec064d646e0fe4800f5ac80a9095394b5869137d62988e8f3da',
  },
  contests: [
    partisanContest(
      'hi-statewide-2022-governor-contests',
      GOVERNOR,
      2022,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2022-lieutenant-governor-contests',
      LIEUTENANT_GOVERNOR,
      2022,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2022-us-senate-contests',
      US_SENATE,
      2022,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2022-us-house-contests',
      US_HOUSE,
      2022,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2022-state-senate-a-contests',
      STATE_SENATE_A,
      2022,
      DATES,
      `${SENATE} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2022-state-senate-b-contests',
      STATE_SENATE_B,
      2022,
      DATES,
      `${SENATE} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2022-state-house-contests',
      STATE_HOUSE,
      2022,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    nonpartisanContest(
      'hi-statewide-2022-oha-maui-contests',
      OHA_MAUI,
      2022,
      DATES,
      `${OHA} … ${PRIMARY} … ${GENERAL}`,
    ),
  ],
  cases: [
    paperCase(
      'hi-statewide-2022-primary-governor',
      GOVERNOR,
      primary('democratic'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2022-primary-lieutenant-governor',
      LIEUTENANT_GOVERNOR,
      primary('republican'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2022-primary-us-senate',
      US_SENATE,
      primary('green'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2022-primary-us-house',
      US_HOUSE,
      primary('libertarian'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2022-primary-state-senate',
      STATE_SENATE_B,
      primary('aloha_aina'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2022-primary-state-house',
      STATE_HOUSE,
      primary('constitution'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2022-primary-oha-maui',
      OHA_MAUI,
      { date: DATES.primary, kind: 'primary', party: null },
      'nonpartisan',
      CLOSES,
      FILING,
    ),
  ],
};
