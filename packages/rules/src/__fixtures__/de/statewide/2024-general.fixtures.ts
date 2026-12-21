// The 2024-11-05 general election, as the Department of Elections' 2024 election calendar
// publishes it (PIPE-rules-fixtures): unaffiliated candidates' petitions circulated from 1 January
// and filed with the declaration by 1 September, and write-in declarations by 4:30 p.m. on
// 20 September; 1 September 2024 was a Sunday and 2 September Labor Day, so the declaration
// was due on Tuesday 3 September (15 Del. C. § 102).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, INSURANCE_COMMISSIONER, LIEUTENANT_GOVERNOR, SENATE_B, STATE_HOUSE, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title: 'State of Delaware, Department of Elections, 2024 Election Calendar (Ver. 4/3/2024)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2024ElectionCalendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: '1fcff1a2bdf93fe18e794b4ad60da2d4692e165e99c38f7fe4482ff7801ac115',
} as const;

const QUOTE = 'January 1, 2024 through July 15, 2024 Persons desiring to appear on the ballot in the 2024 General Election as unaffiliated with a political party may begin to circulate petitions and have petitions executed. … September 3, 2024 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions for Statewide elective office to the State Election Commissioner, and for all other elective offices to the respective Department of Elections County Office. … September 20, 2024 at 4:30 p.m. DEADLINE for a person, for the November 5, 2024 General Election, to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices (General Assembly and county) with the respective County Office in which the election is to be held.';

export const fixture: RulesFixture = {
  state: 'DE',
  source: SOURCE,
  contests: [],
  cases: [GOVERNOR, LIEUTENANT_GOVERNOR, INSURANCE_COMMISSIONER, US_SENATE, US_HOUSE, SENATE_B, STATE_HOUSE].map((office) => ({
    id: `de-statewide-2024-general-${caseKey(office)}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent' as const,
        petitionOpens: '2024-01-01',
        petitionDue: '2024-09-03',
        closesOn: '2024-09-03',
        closesTime: '16:30',
      },
      {
        track: 'write_in' as const,
        closesOn: '2024-09-20',
        closesTime: '16:30',
      },
    ],
    quote: QUOTE,
  })),
};
