import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { US_REPRESENTATIVE, primaryCases } from './offices.ts';

// The State Board of Elections' 2020 Presidential Election Calendar: the primary and general dates and each party's
// certificate of candidacy for the primary.
const QUOTE_DATES =
  'Primary Election - June 2, 2020 (changed from April 28, 2020) General Election - November 3, 2020';
const QUOTE_FILING =
  'Friday, January 24, 2020 9 pm Certificate of Candidacy Deadline for candidates to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2)';
const QUOTE_WITHDRAWAL =
  'Monday, February 3, 2020 Withdrawal of Candidacy Deadline to withdraw candidacy. Within 10 days after deadline for filing Certificate of Candidacy . EL § 5-502(a)';
const OFFICES: readonly (readonly [string, Office])[] = [['us-house', US_REPRESENTATIVE]];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2020 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2020/2020%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ee603dc9cbdc0a42b03f93699244affaa1623124481652895df3ba57e61f883f',
  },
  contests: [
    {
      id: 'md-2020-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2020,
      expect: [
        { date: '2020-06-02', kind: 'primary', party: 'democratic' },
        { date: '2020-06-02', kind: 'primary', party: 'republican' },
        { date: '2020-11-03', kind: 'general', party: null },
      ],
      quote: QUOTE_DATES,
    },
  ],
  cases: [
    ...primaryCases(
      2020,
      '2020-06-02',
      OFFICES,
      { track: 'party_primary', closesOn: '2020-01-24', closesTime: '21:00' },
      QUOTE_FILING,
    ),
    ...primaryCases(
      2020,
      '2020-06-02',
      OFFICES,
      { track: 'party_primary', withdrawalDeadline: '2020-02-03' },
      QUOTE_WITHDRAWAL,
    ).map((c) => ({ ...c, id: `${c.id}-withdrawal` })),
  ],
};
