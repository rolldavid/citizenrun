// The 2025 Minnesota Combined Elections Calendar: the early filing period before the August 12,
// 2025 primary of cities that hold one, its withdrawal, and the late filing period before the
// November 4, 2025 general election (98 to 84 days, before Laws 2025, chapter 39 took effect).
import type { RulesFixture } from '../../../types.ts';
import { oneCase } from './offices.ts';

const EARLY =
  'May 20, 2025 Tuesday June 03, 2025 Tuesday Candidate filing period for jurisdictions with a primary (known as the early filing period) - opens 84 days before election and closes 70 days before election.';
const EARLY_WITHDRAWAL =
  'June 05, 2025 Thursday June 05, 2025 Thursday Last day for (early filing) candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal - within 2 days after filing closes.';
const LATE =
  "July 29, 2025 Tuesday August 12, 2025 Tuesday Candidate filing period (a.k.a. the late filing period) for Cities without a Primary, Towns with November Elections and School Districts without a Primary - opens 98 days before election and closes 84 days before election. The municipal clerk's office must be open for filing from 1-5 p.m. on the last day of the filing period.";

const PRIMARY = { date: '2025-08-12', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: '2025 Minnesota Combined Elections Calendar',
    url: 'https://www.sos.mn.gov/media/3v5faygc/combined-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '25f47b3b204cfe4e990e7af11a5b6cb5f48655ca3a37be109326bccfd276a202',
  },
  contests: [],
  cases: [
    oneCase(
      'mn-2025-muni-with-primary',
      'cityWithPrimary',
      PRIMARY,
      [{ track: 'nonpartisan', opensOn: '2025-05-20', closesOn: '2025-06-03' }],
      EARLY,
    ),
    oneCase(
      'mn-2025-muni-with-primary-withdrawal',
      'cityWithPrimary',
      PRIMARY,
      [{ track: 'nonpartisan', withdrawalDeadline: '2025-06-05' }],
      EARLY_WITHDRAWAL,
    ),
    oneCase(
      'mn-2025-muni-no-primary',
      'cityNoPrimary',
      { date: '2025-11-04', kind: 'general', party: null },
      [
        {
          track: 'nonpartisan',
          opensOn: '2025-07-29',
          closesOn: '2025-08-12',
          closesTime: '17:00',
        },
      ],
      LATE,
    ),
  ],
};
