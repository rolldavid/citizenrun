// The 2022 elections of the judges of probate, as the State Election Commission's 2022 Election Calendar states them
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { FILING_OPENS, PROBATE } from './offices.ts';

const CLOSES = 'March 30 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const PRIMARY_DAY = 'June 14 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m.';
const RUNOFF_DAY = 'June 28 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m.';
const GENERAL_DAY = 'November 8 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission, 2022 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2022/10/2022-Election-Calendar-scVOTES-2022-10-21.pdf',
    retrievedOn: '2026-12-08',
    sha256: '793d54f58ca8667b4bbe7820bbebe442b397774d2a79b9c67736a551551d3ec7',
  },
  contests: [
    {
      id: 'sc-2022-probate-contests',
      office: PROBATE,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-06-28', kind: 'primary_runoff', party: 'democratic' },
        { date: '2022-06-28', kind: 'primary_runoff', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_DAY} … ${RUNOFF_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'sc-2022-primary-probate',
      office: PROBATE,
      contest: { date: '2022-06-14', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-16',
          closesOn: '2022-03-30',
          closesTime: '12:00',
        },
      ],
      quote: `${FILING_OPENS} … ${CLOSES}`,
    },
    {
      id: 'sc-2022-general-probate',
      office: PROBATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-07-15',
          closesTime: '12:00',
          petitionDue: '2022-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
