// The 2022-11-08 general election, as the Department of Elections' 2022 election calendar
// publishes it (PIPE-rules-fixtures): unaffiliated candidates' petitions circulated from 1 January
// and filed with the declaration by 1 September, and write-in declarations by 4:30 p.m. on
// 20 September.
import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, AUDITOR, SENATE_A, SENATE_B, STATE_HOUSE, TREASURER, US_HOUSE, caseKey } from './offices.ts';

const SOURCE = {
  title: 'State of Delaware, Department of Elections, 2022 Election Calendar (Ver. 10/7/2022)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2022ElectionCalendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: '071253fa9b725d6044de0e024a998382173c0243b89027a249a930a28effac11',
} as const;

const QUOTE = 'January 1, 2022 through July 15, 2022 Persons running as unaffiliated with a political party may begin to circulate petitions and have petitions executed. … September 1, 2022 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions for Statewide elective office to the State Election Commissioner, and for all other elective offices to the respective Department of Elections County Office. … September 20, 2022 at 4:30 p.m. DEADLINE for people to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices (General Assembly and county) with the respective County Office in which the election is to be held.';

export const fixture: RulesFixture = {
  state: 'DE',
  source: SOURCE,
  contests: [],
  cases: [ATTORNEY_GENERAL, TREASURER, AUDITOR, US_HOUSE, SENATE_A, SENATE_B, STATE_HOUSE].map((office) => ({
    id: `de-statewide-2022-general-${caseKey(office)}`,
    office,
    contest: { date: '2022-11-08', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent' as const,
        petitionOpens: '2022-01-01',
        petitionDue: '2022-09-01',
        closesOn: '2022-09-01',
      },
      {
        track: 'write_in' as const,
        closesOn: '2022-09-20',
        closesTime: '16:30',
      },
    ],
    quote: QUOTE,
  })),
};
