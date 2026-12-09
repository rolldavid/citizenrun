// The 2026 elections of the judges of probate, as the State Election Commission's 2026 Election Calendar states them
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { FILING_OPENS, PROBATE } from './offices.ts';

const CLOSES = 'March 30 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const PRIMARY_DAY = 'June 9 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m.';
const RUNOFF_DAY = 'June 23 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m.';
const GENERAL_DAY = 'November 3 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission, 2026 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2026/11/2026-11-4-Election-Calendar-Draft-scVOTES_.pdf',
    retrievedOn: '2026-12-08',
    sha256: '6ae36bc7c1d02f4c0e9ec9dacf8c32d546204930b6a5119117adb6ddca3b4955',
  },
  contests: [
    {
      id: 'sc-2026-probate-contests',
      office: PROBATE,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-06-23', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-06-23', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_DAY} … ${RUNOFF_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'sc-2026-primary-probate',
      office: PROBATE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-16',
          closesOn: '2026-03-30',
          closesTime: '12:00',
        },
      ],
      quote: `${FILING_OPENS} … ${CLOSES}`,
    },
    {
      id: 'sc-2026-general-probate',
      office: PROBATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-07-15',
          closesTime: '12:00',
          petitionDue: '2026-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
