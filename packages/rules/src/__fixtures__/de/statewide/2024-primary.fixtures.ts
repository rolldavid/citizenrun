// The 2024-09-10 state primary, as the Department of Elections' 2024 election calendar
// publishes it (PIPE-rules-fixtures): the notification of candidacy by 12 noon on the second
// Tuesday in July, withdrawn without forfeiting the fee by 4:30 p.m. on the Friday after. One
// party-primary case per office on the 2024 ballot: the Governor, the Lieutenant Governor, the Insurance Commissioner, U.S. Senator, Representative in Congress, the ten Senate districts of group B and the House.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, INSURANCE_COMMISSIONER, LIEUTENANT_GOVERNOR, SENATE_B, STATE_HOUSE, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title: 'State of Delaware, Department of Elections, 2024 Election Calendar (Ver. 4/3/2024)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2024ElectionCalendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: '1fcff1a2bdf93fe18e794b4ad60da2d4692e165e99c38f7fe4482ff7801ac115',
} as const;

const DATES = 'September 10, 2024 State Primary Election Polls open from 7 a.m. … November 5, 2024 2024 General Election Polls open from 7 a.m.';

const QUOTE = 'July 9, 2024 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 12, 2024 at 4:30 p.m. DEADLINE for filed candidates to withdraw without forfeiting filing fees.';

export const fixture: RulesFixture = {
  state: 'DE',
  source: SOURCE,
  contests: [GOVERNOR, LIEUTENANT_GOVERNOR, INSURANCE_COMMISSIONER, US_SENATE, US_HOUSE, SENATE_B, STATE_HOUSE].map((office) => ({
    id: `de-2024-${caseKey(office)}-contests`,
    office,
    year: 2024,
    expect: [
      { date: '2024-09-10', kind: 'primary', party: 'democratic' } as const,
      { date: '2024-09-10', kind: 'primary', party: 'republican' } as const,
      { date: '2024-11-05', kind: 'general', party: null } as const,
    ],
    quote: DATES,
  })),
  cases: [GOVERNOR, LIEUTENANT_GOVERNOR, INSURANCE_COMMISSIONER, US_SENATE, US_HOUSE, SENATE_B, STATE_HOUSE].map((office) => ({
    id: `de-statewide-2024-primary-${caseKey(office)}`,
    office,
    contest: { date: '2024-09-10', kind: 'primary', party: 'democratic' } as const,
    expect: [
      {
        track: 'party_primary' as const,
        closesOn: '2024-07-09',
        closesTime: '12:00',
        withdrawalDeadline: '2024-07-12',
      },
    ],
    quote: QUOTE,
  })),
};
