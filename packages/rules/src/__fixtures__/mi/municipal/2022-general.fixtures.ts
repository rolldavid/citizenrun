// The Bureau of Elections' 2022 Michigan Election Dates booklet: the August 2 primary, the petitions
// of 19 April (the fifteenth Tuesday before it), the village petitions of 26 July (the fifteenth
// Tuesday before the November 8 general) and the write-in declarations of 22 July and 28 October.
// Grand Rapids's gubernatorial-cycle commissioners and every village office are elected in 2022.
import type { RulesFixture } from '../../../types.ts';
import { GR_COMMISSIONER, SOURCE_2022, VILLAGE_OFFICES, cases, contestsOf } from './offices.ts';
import type { Named } from './offices.ts';

const QUOTE_DATES = 'August 2, 2022 Primary and November 8, 2022 General Election';
const QUOTE_PETITIONS =
  'By 4:00 p.m., April 19, 2022 Candidates for partisan and nonpartisan offices (other than judicial candidates) file nominating petitions (or fees if applicable) and Affidavit of Identity for the August primary. Withdrawal deadline elapses at 4:00 p.m. on April 22.';
const QUOTE_VILLAGE =
  'By 4:00 p.m., July 26, 2022 Candidates for village offices file an Affidavit of Identity and a nonpartisan nominating petition. Withdrawal deadline elapses at 4:00 p.m. on July 29.';
const QUOTE_PRIMARY_WRITE_IN =
  'By 4:00 p.m., July 22, 2022 Write-in candidates other than write-in candidates who seek precinct delegate positions file Declaration of Intent forms for the August primary.';
const QUOTE_GENERAL_WRITE_IN =
  'By 4:00 p.m., Oct. 28, 2022 Write-in candidates file Declaration of Intent forms for the November general election.';
const PRIMARY = { date: '2022-08-02', kind: 'primary', party: null } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const GR: Named = [['grand-rapids-commissioner', GR_COMMISSIONER]];
const GENERAL_WRITE_IN = { track: 'write_in', closesOn: '2022-10-28', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: [
    ...contestsOf(2022, GR, [PRIMARY, GENERAL], QUOTE_DATES),
    ...contestsOf(2022, VILLAGE_OFFICES, [GENERAL], QUOTE_DATES),
  ],
  cases: [
    ...cases(
      2022,
      PRIMARY,
      GR,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2022-04-19',
        closesTime: '16:00',
        withdrawalDeadline: '2022-04-22',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2022,
      PRIMARY,
      GR,
      'primary-write-in',
      { track: 'write_in', closesOn: '2022-07-22', closesTime: '16:00' },
      QUOTE_PRIMARY_WRITE_IN,
    ),
    ...cases(2022, GENERAL, GR, 'general-write-in', GENERAL_WRITE_IN, QUOTE_GENERAL_WRITE_IN),
    ...cases(
      2022,
      GENERAL,
      VILLAGE_OFFICES,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2022-07-26',
        closesTime: '16:00',
        withdrawalDeadline: '2022-07-29',
      },
      QUOTE_VILLAGE,
    ),
    ...cases(
      2022,
      GENERAL,
      VILLAGE_OFFICES,
      'general-write-in',
      GENERAL_WRITE_IN,
      QUOTE_GENERAL_WRITE_IN,
    ),
  ],
};
