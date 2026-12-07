// The 2026 calendar: the primary of May 12 and the general of November 3, 2026, the candidate
// filing period from January 12 to Saturday, January 31, the withdrawal deadlines, the nomination
// certificate moved from Saturday, August 1 to Monday, August 3, and the general's write-in deadline.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { COMMISSION, COUNTY_OFFICES, electedYear } from './offices.ts';

const DATES = 'PRIMARY ELECTION – May 12, 2026 GENERAL ELECTION – November 3, 2026';
const FILING =
  'January 12 - January 31, 2026 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding Primary Election, candidates for nomination or election in the Primary Election file certificates of announcement of candidacy and filing fee with:';
const MIDNIGHT =
  'Mailed Certificate of Announcement Deadline: Must be postmarked by the U.S. Postal Service before midnight E.S.T. on January 31, 2026.';
const WITHDRAW = 'February 17, 2026 Last Day for Candidate to Withdraw from Primary Election';
const NO_PARTY =
  'Note: The deadline in code is August 1. However, that deadline falls on a Saturday in 2026, so the deadline is extended to the next business day per W. Va. Code § 2-2-2.';
const NO_PARTY_DATE =
  'No later than August 3 preceding the General Election, certificates nominating candidates are to be filed with the Secretary of State or the County Clerk, depending upon the office being sought.';
const GENERAL_WITHDRAW = 'August 11, 2026 Last Day for Candidate to Withdraw from General Election';
const WRITE_IN = 'September 15, 2026 Write-In Candidate Filing Deadline for General Election';

export const fixture: RulesFixture = {
  state: 'WV',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'wv-2026-county-commission-contests',
      office: COMMISSION,
      year: 2026,
      expect: electedYear('2026-05-12', '2026-11-03'),
      quote: DATES,
    },
  ],
  cases: COUNTY_OFFICES.flatMap((office) => [
    {
      id: `wv-2026-primary-${office.templateKey}`,
      office,
      contest: { date: '2026-05-12', kind: 'primary', party: 'democratic' } as const,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-12',
          closesOn: '2026-01-31',
          closesTime: '23:59',
          withdrawalDeadline: '2026-02-17',
        },
      ],
      quote: `${FILING} ${MIDNIGHT} ${WITHDRAW}`,
    },
    {
      id: `wv-2026-general-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
      expect: [
        { track: 'independent', closesOn: '2026-08-03', withdrawalDeadline: '2026-08-11' },
        { track: 'write_in', closesOn: '2026-09-15' },
      ],
      quote: `${NO_PARTY_DATE} ${NO_PARTY} ${GENERAL_WITHDRAW} ${WRITE_IN}`,
    },
  ]),
};
