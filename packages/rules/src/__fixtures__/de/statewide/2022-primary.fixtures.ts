// The 2022-09-13 state primary, as the Department of Elections' 2022 election calendar
// publishes it (PIPE-rules-fixtures): the notification of candidacy by 12 noon on the second
// Tuesday in July, withdrawn without forfeiting the fee by 4:30 p.m. on the Friday after. One
// party-primary case per office on the 2022 ballot: the Attorney General, the State Treasurer, the Auditor of Accounts, Representative in Congress, all 21 Senate districts and the House.
import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, AUDITOR, SENATE_A, SENATE_B, STATE_HOUSE, TREASURER, US_HOUSE, caseKey } from './offices.ts';

const SOURCE = {
  title: 'State of Delaware, Department of Elections, 2022 Election Calendar (Ver. 10/7/2022)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2022ElectionCalendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: '071253fa9b725d6044de0e024a998382173c0243b89027a249a930a28effac11',
} as const;

const DATES = 'September 13, 2022 Primary Election Polls open from 7 a.m. … November 8, 2022 General Election Polls open from 7 a.m.';

const QUOTE = 'July 12, 2022 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 15, 2022 at 4:30 p.m. DEADLINE for filed candidates to withdraw or file for a different office without forfeiting filing fees.';

export const fixture: RulesFixture = {
  state: 'DE',
  source: SOURCE,
  contests: [ATTORNEY_GENERAL, TREASURER, AUDITOR, US_HOUSE, SENATE_A, SENATE_B, STATE_HOUSE].map((office) => ({
    id: `de-2022-${caseKey(office)}-contests`,
    office,
    year: 2022,
    expect: [
      { date: '2022-09-13', kind: 'primary', party: 'democratic' } as const,
      { date: '2022-09-13', kind: 'primary', party: 'republican' } as const,
      { date: '2022-11-08', kind: 'general', party: null } as const,
    ],
    quote: DATES,
  })),
  cases: [ATTORNEY_GENERAL, TREASURER, AUDITOR, US_HOUSE, SENATE_A, SENATE_B, STATE_HOUSE].map((office) => ({
    id: `de-statewide-2022-primary-${caseKey(office)}`,
    office,
    contest: { date: '2022-09-13', kind: 'primary', party: 'democratic' } as const,
    expect: [
      {
        track: 'party_primary' as const,
        closesOn: '2022-07-12',
        closesTime: '12:00',
        withdrawalDeadline: '2022-07-15',
      },
    ],
    quote: QUOTE,
  })),
};
