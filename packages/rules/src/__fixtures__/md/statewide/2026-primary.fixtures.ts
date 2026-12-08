import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { GOVERNOR, STATE_OFFICES, US_REPRESENTATIVE, primaryCases } from './offices.ts';

// The State Board of Elections' 2026 Gubernatorial Election Calendar: the primary and general dates and each party's
// certificate of candidacy for the primary.
const QUOTE_DATES =
  '2026 Primary - June 23 & General - November 3';
const QUOTE_FILING =
  'Tuesday, February 24, 2026 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy. Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1) Friday, March 06, 2026 COB Withdrawal of Candidacy Deadline for a candidate to withdraw his or her candidacy before the primary election. Within 10 days after the deadline to file a Certificate of Candidacy. EL § 5-502(a)';
const OFFICES: readonly (readonly [string, Office])[] = STATE_OFFICES;

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2026 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8319b01f12e0c257210bbfde622e209beea4a9e3ce145e6433c3040ec9237ae0',
  },
  contests: [
    {
      id: 'md-2026-governor-contests',
      office: GOVERNOR,
      year: 2026,
      expect: [
        { date: '2026-06-23', kind: 'primary', party: 'democratic' },
        { date: '2026-06-23', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
    {
      id: 'md-2026-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2026,
      expect: [
        { date: '2026-06-23', kind: 'primary', party: 'democratic' },
        { date: '2026-06-23', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
  ],
  cases: primaryCases(
    2026,
    '2026-06-23',
    OFFICES,
    {
      track: 'party_primary',
      closesOn: '2026-02-24',
      closesTime: '21:00',
      withdrawalDeadline: '2026-03-06',
    },
    QUOTE_FILING,
  ),
};
