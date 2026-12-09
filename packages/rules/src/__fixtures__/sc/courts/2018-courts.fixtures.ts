// The 2018 filing dates of a judge of probate, as the State Election Commission's 2018 Election Calendar states them
// (PIPE-rules-fixtures).
// No 2018 publication read names the parties that held primaries, so the year's contests are not a
// fixture; its filing dates are, 15 July 2018 being a Sunday.
import type { RulesFixture } from '../../../types.ts';
import { FILING_OPENS, PROBATE } from './offices.ts';

const CLOSES = 'March 30 12:00 noon Candidate filing closes';
const PETITION =
  'July 16 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission, 2018 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2022/07/2018-Election-Calendar-2018-10-26.pdf',
    retrievedOn: '2026-12-08',
    sha256: '09c81dcfbb954da7cbd675b29eef3ca544fe60716c552045d3ee9695a97949b8',
  },
  contests: [],
  cases: [
    {
      id: 'sc-2018-primary-probate',
      office: PROBATE,
      contest: { date: '2018-06-12', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2018-03-16',
          closesOn: '2018-03-30',
          closesTime: '12:00',
        },
      ],
      quote: `${FILING_OPENS} … ${CLOSES}`,
    },
    {
      id: 'sc-2018-general-probate',
      office: PROBATE,
      contest: { date: '2018-11-06', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2018-07-16',
          closesTime: '12:00',
          petitionDue: '2018-07-16',
        },
      ],
      quote: PETITION,
    },
  ],
};
