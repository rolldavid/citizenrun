import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { GOVERNOR, STATE_OFFICES, US_REPRESENTATIVE, US_SENATOR, primaryCases } from './offices.ts';

// The State Board of Elections' 2018 Gubernatorial Election Calendar: the primary and general dates and each party's
// certificate of candidacy for the primary.
const QUOTE_DATES =
  'Primary Election - June 26, 2018 General Election - November 6, 2018';
const QUOTE_FILING =
  'Tuesday, February 27, 2018 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1)';
const OFFICES: readonly (readonly [string, Office])[] = [...STATE_OFFICES, ['us-senate', US_SENATOR]];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2018 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'e0b0549e06854e2e9b45dbbcb199d1fcff0e5fa19b7fcd679785d84223d8ddd5',
  },
  contests: [
    {
      id: 'md-2018-governor-contests',
      office: GOVERNOR,
      year: 2018,
      expect: [
        { date: '2018-06-26', kind: 'primary', party: 'democratic' },
        { date: '2018-06-26', kind: 'primary', party: 'republican' },
        { date: '2018-11-06', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
    {
      id: 'md-2018-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2018,
      expect: [
        { date: '2018-06-26', kind: 'primary', party: 'democratic' },
        { date: '2018-06-26', kind: 'primary', party: 'republican' },
        { date: '2018-11-06', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
  ],
  cases: primaryCases(
    2018,
    '2018-06-26',
    OFFICES,
    { track: 'party_primary', closesOn: '2018-02-27', closesTime: '21:00' },
    QUOTE_FILING,
  ),
};
