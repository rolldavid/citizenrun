// The 2024 Minnesota Secretary of State Elections Calendar: the March 12, 2024 and March 11, 2025
// town elections with their affidavit periods, the early filing period before the August 13, 2024
// primary, and the late filing period before the November 5, 2024 general election (98 to 84 days,
// before Laws 2025, chapter 39).
import type { RulesFixture } from '../../../types.ts';
import { oneCase, townContest } from './offices.ts';

const TOWN_2024 =
  'January 02, 2024 Tuesday January 16, 2024 Tuesday Time period for Town March Elections candidate filings. Filing offices must be open for filing from 1-5 p.m. on the last day of filing - 70-56 days before the election.';
const TOWN_2024_WITHDRAWAL =
  'January 18, 2024 Thursday January 18, 2024 Thursday Candidates for March township election may withdraw until 5 p.m. – within two days after filing closes.';
const TOWN_2024_DAY =
  'March 12, 2024 Tuesday March 12, 2024 Tuesday March Town Election Day: 2nd Tuesday in March.';
const EARLY =
  'May 21, 2024 Tuesday June 04, 2024 Tuesday Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period) - opens 84 days before election and closes 70 days before election.';
const LATE =
  "July 30, 2024 Tuesday August 13, 2024 Tuesday Candidate filing period (a.k.a. the late filing period) for Cities without a Primary, Towns with November Elections and School Districts without a Primary - opens 98 days before election and closes 84 days before election. The municipal clerk's office must be open for filing from 1-5 p.m. on the last day of the filing period.";
const LATE_WITHDRAWAL =
  'August 15, 2024 Thursday August 15, 2024 Thursday Last day for "late filing" candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal.';
const TOWN_2025 =
  'December 31, 2024 Tuesday January 14, 2025 Tuesday Time period for Town March Elections candidate filings. Filing offices must be open for filing from 1-5 p.m. on the last day of filing – 70 to 56 days before the election.';
const TOWN_2025_WITHDRAWAL =
  'January 16, 2025 Thursday January 16, 2025 Thursday March township elections candidates may withdraw until 5 p.m. - two days after filing period closes.';
const TOWN_2025_DAY =
  'March 11, 2025 Tuesday March 11, 2025 Tuesday TOWNSHIP ELECTION DAY: 2nd Tuesday in March.';

const TOWN_2024_CONTEST = { date: '2024-03-12', kind: 'general', party: null } as const;
const TOWN_2025_CONTEST = { date: '2025-03-11', kind: 'general', party: null } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: '2024 Minnesota Secretary of State Elections Calendar',
    url: 'https://www.sos.mn.gov/media/5210/secretary-of-state-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'e8c03533ee66173daac1b4a31c63b239eb6acaf21c2e32cc90f981f2407d2b81',
  },
  contests: [
    townContest('mn-2024-muni-town-day', '2024-03-12', TOWN_2024_DAY),
    townContest('mn-2025-muni-town-day', '2025-03-11', TOWN_2025_DAY),
  ],
  cases: [
    oneCase(
      'mn-2024-muni-town-filing',
      'town',
      TOWN_2024_CONTEST,
      [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-02',
          closesOn: '2024-01-16',
          closesTime: '17:00',
        },
      ],
      TOWN_2024,
    ),
    oneCase(
      'mn-2024-muni-town-withdrawal',
      'town',
      TOWN_2024_CONTEST,
      [{ track: 'nonpartisan', withdrawalDeadline: '2024-01-18' }],
      TOWN_2024_WITHDRAWAL,
    ),
    oneCase(
      'mn-2024-muni-with-primary',
      'cityWithPrimary',
      { date: '2024-08-13', kind: 'primary', party: null },
      [{ track: 'nonpartisan', opensOn: '2024-05-21', closesOn: '2024-06-04' }],
      EARLY,
    ),
    oneCase(
      'mn-2024-muni-no-primary',
      'cityNoPrimary',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2024-07-30',
          closesOn: '2024-08-13',
          closesTime: '17:00',
        },
      ],
      LATE,
    ),
    oneCase(
      'mn-2024-muni-no-primary-withdrawal',
      'cityNoPrimary',
      GENERAL,
      [{ track: 'nonpartisan', withdrawalDeadline: '2024-08-15' }],
      LATE_WITHDRAWAL,
    ),
    oneCase(
      'mn-2025-muni-town-filing',
      'town',
      TOWN_2025_CONTEST,
      [
        {
          track: 'nonpartisan',
          opensOn: '2024-12-31',
          closesOn: '2025-01-14',
          closesTime: '17:00',
        },
      ],
      TOWN_2025,
    ),
    oneCase(
      'mn-2025-muni-town-withdrawal',
      'town',
      TOWN_2025_CONTEST,
      [{ track: 'nonpartisan', withdrawalDeadline: '2025-01-16' }],
      TOWN_2025_WITHDRAWAL,
    ),
  ],
};
