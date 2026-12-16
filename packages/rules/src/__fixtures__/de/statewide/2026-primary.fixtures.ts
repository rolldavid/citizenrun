// The 2026-09-15 state primary, as the Department of Elections' 2026 election calendar
// publishes it (PIPE-rules-fixtures): the notification of candidacy by 12 noon on the second
// Tuesday in July, withdrawn without forfeiting the fee by 4:30 p.m. on the Friday after. One
// party-primary case per office on the 2026 ballot: the Attorney General, the State Treasurer, the Auditor of Accounts, U.S. Senator, Representative in Congress, the eleven Senate districts of group A and the House.
import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, AUDITOR, SENATE_A, STATE_HOUSE, TREASURER, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title: 'State of Delaware, Department of Elections, 2026 Election Calendar (Ver. 12/11/2025)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2026ElectionCalendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: '52ce2d3a1d551830d929d9354f4be55d576ae6ed110e14dde560b3f4b8071775',
} as const;

const DATES = 'September 15, 2026 State Primary Election Polls open from 7 a.m. … November 3, 2026 2026 General Election Polls open from 7 a.m.';

const QUOTE = 'July 14, 2026 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 17, 2026 at 4:30 p.m. DEADLINE for filed candidates to withdraw without forfeiting filing fees.';

export const fixture: RulesFixture = {
  state: 'DE',
  source: SOURCE,
  contests: [ATTORNEY_GENERAL, TREASURER, AUDITOR, US_SENATE, US_HOUSE, SENATE_A, STATE_HOUSE].map((office) => ({
    id: `de-2026-${caseKey(office)}-contests`,
    office,
    year: 2026,
    expect: [
      { date: '2026-09-15', kind: 'primary', party: 'democratic' } as const,
      { date: '2026-09-15', kind: 'primary', party: 'republican' } as const,
      { date: '2026-11-03', kind: 'general', party: null } as const,
    ],
    quote: DATES,
  })),
  cases: [ATTORNEY_GENERAL, TREASURER, AUDITOR, US_SENATE, US_HOUSE, SENATE_A, STATE_HOUSE].map((office) => ({
    id: `de-statewide-2026-primary-${caseKey(office)}`,
    office,
    contest: { date: '2026-09-15', kind: 'primary', party: 'democratic' } as const,
    expect: [
      {
        track: 'party_primary' as const,
        closesOn: '2026-07-14',
        closesTime: '12:00',
        withdrawalDeadline: '2026-07-17',
      },
    ],
    quote: QUOTE,
  })),
};
