// The Wayne County Clerk's August to November 2026 Election Dates: the August 4 primary, the
// petitions of 21 April, the village petitions of 21 July and the write-in declarations of 24 July
// and 23 October. Grand Rapids's gubernatorial-cycle commissioners and every village office are
// elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { GR_COMMISSIONER, SOURCE_2026, VILLAGE_OFFICES, cases, contestsOf } from './offices.ts';
import type { Named } from './offices.ts';

const QUOTE_DATES = 'August 4, 2026 – Primary November 3, 2026 – General Election';
const QUOTE_PETITIONS =
  'Tuesday, April 21, 2026 4 p.m. Nominating petitions (or $100 if applicable) and Affidavits of Identity for partisan and nonpartisan candidates due. Withdrawal deadline elapses at 4 p.m. on April 24.';
const QUOTE_VILLAGE =
  'Tuesday, July 21, 2026 4 p.m. Deadline for candidates for village offices to file an Affidavit of Identity and a nonpartisan nominating petition. Withdrawal deadline elapses at 4 p.m. on July 24.';
const QUOTE_PRIMARY_WRITE_IN =
  "Friday, July 24, 2026 4 p.m. Write-in candidates' Declaration of Intent form for August Primary due to respective filing official.";
const QUOTE_GENERAL_WRITE_IN =
  "Friday, October 23, 2026 4 p.m. Write-in candidates' Declaration of Intent form due to respective filing official.";
const PRIMARY = { date: '2026-08-04', kind: 'primary', party: null } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const GR: Named = [['grand-rapids-commissioner', GR_COMMISSIONER]];
const GENERAL_WRITE_IN = { track: 'write_in', closesOn: '2026-10-23', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: [
    ...contestsOf(2026, GR, [PRIMARY, GENERAL], QUOTE_DATES),
    ...contestsOf(2026, VILLAGE_OFFICES, [GENERAL], QUOTE_DATES),
  ],
  cases: [
    ...cases(
      2026,
      PRIMARY,
      GR,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2026-04-21',
        closesTime: '16:00',
        withdrawalDeadline: '2026-04-24',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2026,
      PRIMARY,
      GR,
      'primary-write-in',
      { track: 'write_in', closesOn: '2026-07-24', closesTime: '16:00' },
      QUOTE_PRIMARY_WRITE_IN,
    ),
    ...cases(2026, GENERAL, GR, 'general-write-in', GENERAL_WRITE_IN, QUOTE_GENERAL_WRITE_IN),
    ...cases(
      2026,
      GENERAL,
      VILLAGE_OFFICES,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2026-07-21',
        closesTime: '16:00',
        withdrawalDeadline: '2026-07-24',
      },
      QUOTE_VILLAGE,
    ),
    ...cases(
      2026,
      GENERAL,
      VILLAGE_OFFICES,
      'general-write-in',
      GENERAL_WRITE_IN,
      QUOTE_GENERAL_WRITE_IN,
    ),
  ],
};
