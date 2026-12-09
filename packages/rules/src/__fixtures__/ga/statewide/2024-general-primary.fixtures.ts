import type { RulesFixture } from '../../../types.ts';
import { BIENNIAL_OFFICES, REPRESENTATIVE, US_REPRESENTATIVE, cases, cycle } from './offices.ts';

// The Secretary of State's 2024 Election Calendar, as Decatur County publishes it: the year's
// elections table and the first and last days of qualifying for party candidates.
const QUOTE_DATES =
  'General Primary / Nonpartisan Election May 21, 2024 April 29 – May 17 04/22/2024 General Primary / Nonpartisan Runoff June 18, 2024 As soon as possible, but no later than June 10 – June 14 04/22/2024 General Runoff for Federal Offices 05/20/2024 General Election November 5, 2024 October 15 – November 1 10/07/2024 General Runoff December 3, 2024';
const QUOTE_OPENS =
  'March 4, 2024 9:00 am FIRST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL The qualifying period for a candidate to file and qualify to appear on the ballot. O.C.G.A. § 21-2-132(d)';
const QUOTE_CLOSES =
  'March 8, 2024 12:00 noon LAST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL Last day for a candidate to file and pay fees, file a pauper’s affidavit. O.C.G.A. § 21-2-132(d)';
const PRIMARY = { date: '2024-05-21', kind: 'primary', party: 'democratic' } as const;
const YEAR = cycle('2024-05-21', '2024-06-18', '2024-11-05', '2024-12-03');

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2024 Election Calendar',
    url: 'https://decaturcountyga.gov/wp-content/uploads/2023/12/2024-Georgia-State-Elections-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
  },
  contests: [
    {
      id: 'ga-2024-house-contests',
      office: REPRESENTATIVE,
      year: 2024,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
    {
      id: 'ga-2024-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2024,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
  ],
  cases: [
    ...cases(
      2024,
      PRIMARY,
      BIENNIAL_OFFICES,
      'primary-opens',
      { track: 'party_primary', opensOn: '2024-03-04' },
      QUOTE_OPENS,
    ),
    ...cases(
      2024,
      PRIMARY,
      BIENNIAL_OFFICES,
      'primary',
      { track: 'party_primary', closesOn: '2024-03-08', closesTime: '12:00' },
      QUOTE_CLOSES,
    ),
  ],
};
