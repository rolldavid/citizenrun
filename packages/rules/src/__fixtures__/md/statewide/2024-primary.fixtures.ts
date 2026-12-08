import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { US_REPRESENTATIVE, US_SENATOR, primaryCases } from './offices.ts';

// The State Board of Elections' 2024 Presidential Election Calendar: the primary and general dates and each party's
// certificate of candidacy for the primary. The calendar's heading still names the primary of 23 April, so the
// dates are the primary's row and the general's row of its table, one after the other.
const QUOTE_DATES =
  'Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day. Tuesday, November 5, 2024 7 am to 8 pm General Election Presidential General Election Day. Tuesday after the first Monday in November.';
const QUOTE_FILING =
  'Friday, February 9, 2024 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2)';
const QUOTE_WITHDRAWAL =
  'Monday, February 19, 2024 Monday, February 19, 2024 Tuesday, February 20, 2024 COB Withdrawal of Candidacy Deadline for a candidate to withdraw candidacy before primary election. Within 10 days after the deadline to file a Certificate of Candidacy . EL § 5-502(a)';
const OFFICES: readonly (readonly [string, Office])[] = [
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2024 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
  },
  contests: [
    {
      id: 'md-2024-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2024,
      expect: [
        { date: '2024-05-14', kind: 'primary', party: 'democratic' },
        { date: '2024-05-14', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
  ],
  cases: [
    ...primaryCases(
      2024,
      '2024-05-14',
      OFFICES,
      { track: 'party_primary', closesOn: '2024-02-09', closesTime: '21:00' },
      QUOTE_FILING,
    ),
    ...primaryCases(
      2024,
      '2024-05-14',
      OFFICES,
      { track: 'party_primary', withdrawalDeadline: '2024-02-20' },
      QUOTE_WITHDRAWAL,
    ).map((c) => ({ ...c, id: `${c.id}-withdrawal` })),
  ],
};
