// The 2026 primary of the statewide family's offices, as the Office of Elections' Candidate's
// Manual, 2026 Elections, states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { nonpartisanContest, paperCase, partisanContest } from './build.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  OHA_MAUI,
  STATE_HOUSE,
  STATE_SENATE_A,
  US_HOUSE,
} from './offices.ts';

const PARTIES =
  'The Democratic Party of Hawaii, Libertarian Party of Hawaii, and the Hawaii Republican Party must file their party rules and officers with the Office of Elections by this deadline.';
const PRIMARY = 'Sat | Aug 8, 2026 PRIMARY ELECTION';
const GENERAL = 'Tue | Nov 3, 2026 GENERAL ELECTION';
const FILING = 'The deadline to file your nomination paper is June 2, 2026, 4:30 PM.';
const GOVERNOR_TEAM =
  'In the Primary Election, Governor and Lieutenant Governor are each a separate contest.';
const SENATE =
  '14 of 25 seats; Senate districts 2, 5, 8, 9, 10, 11, 13, 14, 15, 17, 191, 20, 21, 25';
const OHA_SEATS = '5 of 9 nonpartisan seats; Maui resident, Oahu resident, At-Large (3 seats)';
const OHA =
  'If a candidate receives a majority of the votes cast, excluding blank and overvotes, at the Primary Election, the candidate is deemed elected.';

const DATES = {
  primary: '2026-08-08',
  general: '2026-11-03',
  parties: ['democratic', 'libertarian', 'republican'],
} as const;
const CLOSES = '2026-06-02';
const primary = (party: string) => ({ date: DATES.primary, kind: 'primary' as const, party });

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'State of Hawaii Office of Elections, Candidate’s Manual, 2026 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/2026-Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '30c4af1451509b38e05e6e26863e86b30d3df292f4f2a9d2a83e0309fdca3345',
  },
  contests: [
    partisanContest(
      'hi-statewide-2026-governor-contests',
      GOVERNOR,
      2026,
      DATES,
      `${GOVERNOR_TEAM} … ${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2026-lieutenant-governor-contests',
      LIEUTENANT_GOVERNOR,
      2026,
      DATES,
      `${GOVERNOR_TEAM} … ${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2026-us-house-contests',
      US_HOUSE,
      2026,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2026-state-senate-a-contests',
      STATE_SENATE_A,
      2026,
      DATES,
      `${SENATE} … ${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2026-state-house-contests',
      STATE_HOUSE,
      2026,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    nonpartisanContest(
      'hi-statewide-2026-oha-maui-contests',
      OHA_MAUI,
      2026,
      DATES,
      `${OHA_SEATS} … ${OHA} … ${PRIMARY} … ${GENERAL}`,
    ),
  ],
  cases: [
    paperCase(
      'hi-statewide-2026-primary-governor',
      GOVERNOR,
      primary('democratic'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2026-primary-lieutenant-governor',
      LIEUTENANT_GOVERNOR,
      primary('republican'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2026-primary-us-house',
      US_HOUSE,
      primary('libertarian'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2026-primary-state-senate',
      STATE_SENATE_A,
      primary('democratic'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2026-primary-state-house',
      STATE_HOUSE,
      primary('republican'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2026-primary-oha-maui',
      OHA_MAUI,
      { date: DATES.primary, kind: 'primary', party: null },
      'nonpartisan',
      CLOSES,
      FILING,
    ),
  ],
};
