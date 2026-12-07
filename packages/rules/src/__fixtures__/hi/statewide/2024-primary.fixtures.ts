// The 2024 primary of the statewide family's offices, as the Office of Elections' Candidate's
// Manual, 2024 Elections, states it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { nonpartisanContest, paperCase, partisanContest } from './build.ts';
import { OHA_KAUAI, STATE_HOUSE, STATE_SENATE_B, US_HOUSE, US_SENATE } from './offices.ts';

const PARTIES =
  'The Democratic Party of Hawaii, Libertarian Party of Hawaii, and the Hawaii Republican Party must file their party rules and officers with the Office of Elections by this deadline.';
const PRIMARY = 'Primary Election August 10, 2024';
const GENERAL = 'General Election November 5, 2024';
const FILING =
  'Completed nomination papers must be filed by June 4, 2024, 4:30 PM, in order to become a candidate and appear on the ballot.';
const SENATE = '13 of 25, Senate 1, 3, 4, 51, 6, 7, 12, 16, 18, 19, 22, 23, 24';
const OHA_SEATS =
  '4 of 9, nonpartisan, Hawaii resident, Molokai resident, Kauai resident, At-Large';
const OHA =
  'If a candidate receives a majority of the votes cast, excluding blank and overvotes, at the Primary Election, the candidate is deemed elected.';

const DATES = {
  primary: '2024-08-10',
  general: '2024-11-05',
  parties: ['democratic', 'libertarian', 'republican'],
} as const;
const CLOSES = '2024-06-04';
const primary = (party: string) => ({ date: DATES.primary, kind: 'primary' as const, party });

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'State of Hawaii Office of Elections, Candidate’s Manual, 2024 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/2024-Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8ab1ac717aed83979a77b4edb42f46dae8b4c77726dab05de231a06694c1fd16',
  },
  contests: [
    partisanContest(
      'hi-statewide-2024-us-senate-contests',
      US_SENATE,
      2024,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2024-us-house-contests',
      US_HOUSE,
      2024,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2024-state-senate-b-contests',
      STATE_SENATE_B,
      2024,
      DATES,
      `${SENATE} … ${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    partisanContest(
      'hi-statewide-2024-state-house-contests',
      STATE_HOUSE,
      2024,
      DATES,
      `${PARTIES} … ${PRIMARY} … ${GENERAL}`,
    ),
    nonpartisanContest(
      'hi-statewide-2024-oha-kauai-contests',
      OHA_KAUAI,
      2024,
      DATES,
      `${OHA_SEATS} … ${OHA} … ${PRIMARY} … ${GENERAL}`,
    ),
  ],
  cases: [
    paperCase(
      'hi-statewide-2024-primary-us-senate',
      US_SENATE,
      primary('democratic'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2024-primary-us-house',
      US_HOUSE,
      primary('republican'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2024-primary-state-senate',
      STATE_SENATE_B,
      primary('libertarian'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2024-primary-state-house',
      STATE_HOUSE,
      primary('democratic'),
      'party_primary',
      CLOSES,
      FILING,
    ),
    paperCase(
      'hi-statewide-2024-primary-oha-kauai',
      OHA_KAUAI,
      { date: DATES.primary, kind: 'primary', party: null },
      'nonpartisan',
      CLOSES,
      FILING,
    ),
  ],
};
