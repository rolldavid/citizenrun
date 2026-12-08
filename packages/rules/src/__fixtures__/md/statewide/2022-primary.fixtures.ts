import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { GOVERNOR, STATE_OFFICES, US_REPRESENTATIVE, US_SENATOR, primaryCases } from './offices.ts';

// The State Board of Elections' 2022 Gubernatorial Election Calendar: the primary and general dates and each party's
// certificate of candidacy for the primary.
const QUOTE_DATES =
  'Primary Election - July 19, 2022 General Election - November 8, 2022';
const QUOTE_FILING =
  'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals';
const OFFICES: readonly (readonly [string, Office])[] = [...STATE_OFFICES, ['us-senate', US_SENATOR]];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2022 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '78091c1f1c2ada5b7cfd85f92c025d8466a390573c9b1459c4482cd654fd256e',
  },
  contests: [
    {
      id: 'md-2022-governor-contests',
      office: GOVERNOR,
      year: 2022,
      expect: [
        { date: '2022-07-19', kind: 'primary', party: 'democratic' },
        { date: '2022-07-19', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
    {
      id: 'md-2022-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2022,
      expect: [
        { date: '2022-07-19', kind: 'primary', party: 'democratic' },
        { date: '2022-07-19', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
  ],
  cases: primaryCases(
    2022,
    '2022-07-19',
    OFFICES,
    { track: 'party_primary', closesOn: '2022-04-15', closesTime: '21:00' },
    QUOTE_FILING,
  ),
};
