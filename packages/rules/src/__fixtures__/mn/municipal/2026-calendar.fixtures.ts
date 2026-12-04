// The 2026 Minnesota Secretary of State Elections Calendar: the March 10, 2026 and March 9, 2027
// town elections with their affidavit periods, the early filing period before the August 11, 2026
// primary, and the late filing period before the November 3, 2026 general election, the first at
// 112 to 98 days (Laws 2025, chapter 39, article 8, section 77).
import type { RulesFixture } from '../../../types.ts';
import { oneCase, townContest } from './offices.ts';

const NOTIFY =
  'The official receiving the filing shall notify the official responsible for preparing the ballot of the names of the candidates placed on the ballot, any changes to candidates, or other information necessary to prepare the ballot. The notification must be made within one business day of receiving the filing or change or immediately following the close of the filing period, whichever is sooner, unless the clerk and official agree to an alternative notification timeline';
const TOWN_2026 = `Tuesday, December 30, 2025 Tuesday, January 13, 2026 Time period for Town March Elections candidate filings. Filing offices must be open for filing from 1:00 to 5:00 p.m. on the last day of filing. ${NOTIFY} – 70 to 56 days before the election.`;
const TOWN_2026_WITHDRAWAL =
  'Thursday, January 15, 2026 Thursday, January 15, 2026 Candidates for March township election may withdraw until 5:00 p.m. – within two days after filing closes.';
const TOWN_2026_DAY =
  'Tuesday, March 10, 2026 Tuesday, March 10, 2026 March Town Election Day: 2nd Tuesday in March.';
const EARLY = `Tuesday, May 19, 2026 Tuesday, June 2, 2026 Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period). ${NOTIFY} - opens 84 days before election and closes 70 days before election.`;
const EARLY_WITHDRAWAL =
  'Thursday, June 4, 2026 Thursday, June 4, 2026 Last day for (early filing) candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal - within 2 days after filing closes.';
const LATE = `Tuesday, July 14, 2026 Tuesday, July 28, 2026 Candidate filing period (a.k.a. the late filing period) for Cities without a Primary, Towns with November Elections and School Districts without a Primary. ${NOTIFY} - opens 112 days before election and closes 98 days before election. The municipal clerk's office must be open for filing from 1:00 to 5:00 p.m. on the last day of the filing period.`;
const LATE_WITHDRAWAL =
  'Thursday, July 30, 2026 Thursday, July 30, 2026 Last day for "late filing" candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal.';
const TOWN_2027 =
  'Tuesday, December 29, 2026 Tuesday, January 12, 2027 Time period for Town March Elections candidate filings. Filing offices must be open for filing from 1:00 to 5:00 p.m. on the last day of filing.';

const TOWN_2026_CONTEST = { date: '2026-03-10', kind: 'general', party: null } as const;
const PRIMARY = { date: '2026-08-11', kind: 'primary', party: null } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: '2026 Minnesota Secretary of State Elections Calendar',
    url: 'https://www.sos.mn.gov/media/444mstt3/secretary-of-state-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '35b2e3f5beea15b63bf12c2e053c1266a8b6a5ff57eb6ae9f55775c19b00c1ab',
  },
  contests: [townContest('mn-2026-muni-town-day', '2026-03-10', TOWN_2026_DAY)],
  cases: [
    oneCase(
      'mn-2026-muni-town-filing',
      'town',
      TOWN_2026_CONTEST,
      [
        {
          track: 'nonpartisan',
          opensOn: '2025-12-30',
          closesOn: '2026-01-13',
          closesTime: '17:00',
        },
      ],
      TOWN_2026,
    ),
    oneCase(
      'mn-2026-muni-town-withdrawal',
      'town',
      TOWN_2026_CONTEST,
      [{ track: 'nonpartisan', withdrawalDeadline: '2026-01-15' }],
      TOWN_2026_WITHDRAWAL,
    ),
    oneCase(
      'mn-2026-muni-with-primary',
      'cityWithPrimary',
      PRIMARY,
      [{ track: 'nonpartisan', opensOn: '2026-05-19', closesOn: '2026-06-02' }],
      EARLY,
    ),
    oneCase(
      'mn-2026-muni-with-primary-withdrawal',
      'cityWithPrimary',
      PRIMARY,
      [{ track: 'nonpartisan', withdrawalDeadline: '2026-06-04' }],
      EARLY_WITHDRAWAL,
    ),
    oneCase(
      'mn-2026-muni-no-primary',
      'cityNoPrimary',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2026-07-14',
          closesOn: '2026-07-28',
          closesTime: '17:00',
        },
      ],
      LATE,
    ),
    oneCase(
      'mn-2026-muni-no-primary-withdrawal',
      'cityNoPrimary',
      GENERAL,
      [{ track: 'nonpartisan', withdrawalDeadline: '2026-07-30' }],
      LATE_WITHDRAWAL,
    ),
    oneCase(
      'mn-2027-muni-town-filing',
      'town',
      { date: '2027-03-09', kind: 'general', party: null },
      [
        {
          track: 'nonpartisan',
          opensOn: '2026-12-29',
          closesOn: '2027-01-12',
          closesTime: '17:00',
        },
      ],
      TOWN_2027,
    ),
  ],
};
