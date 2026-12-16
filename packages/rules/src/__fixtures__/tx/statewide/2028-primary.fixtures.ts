// The Secretary of State's important election dates for 2028 (published, D-380): the primaries, the
// general and the primary filing period, for the Railroad Commissioner elected that year.
import type { RulesFixture } from '../../../types.ts';
import { RAILROAD_COMMISSIONER } from './offices.ts';

/** Each party's primary, each party's runoff primary and the general, as the page dates them. */
const CONTESTS = [
  { date: '2028-03-07', kind: 'primary', party: 'democratic' },
  { date: '2028-03-07', kind: 'primary', party: 'republican' },
  { date: '2028-05-23', kind: 'primary_runoff', party: 'democratic' },
  { date: '2028-05-23', kind: 'primary_runoff', party: 'republican' },
  { date: '2028-11-07', kind: 'general', party: null },
] as const;

const ELECTION_DATES =
  'Tuesday, March 7, 2028 - Primary Election … Tuesday, May 23, 2028 – Primary Runoff Election … Tuesday, November 7, 2028 - Uniform Election Date';
const FILING =
  'First day to file for all other candidates for offices that are regularly scheduled to be on the Primary ballot; first day for independent candidates to file declaration of intent. Saturday, November 13, 2027 Filing deadline for primary candidates; filing deadline for independent candidates to file declaration of intent. Monday, December 13, 2027 at 6:00 PM';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Important Election Dates',
    url: 'https://www.sos.texas.gov/elections/voter/important-election-dates.shtml',
    retrievedOn: '2026-12-09',
    sha256: 'cb4d22e63871ab35761e4f73958d8cd4398ab664578fbb1a3dd2c16ba7dcffd0',
  },
  contests: [
    {
      id: 'tx-statewide-2028-railroad-commissioner-contests',
      office: RAILROAD_COMMISSIONER,
      year: 2028,
      expect: CONTESTS,
      quote: ELECTION_DATES,
    },
  ],
  cases: [
    {
      id: 'tx-statewide-2028-railroad-commissioner-party-primary',
      office: RAILROAD_COMMISSIONER,
      contest: { date: '2028-03-07', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: FILING,
    },
    {
      id: 'tx-statewide-2028-railroad-commissioner-independent',
      office: RAILROAD_COMMISSIONER,
      contest: { date: '2028-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: FILING,
    },
  ],
};
