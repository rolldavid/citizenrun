// The 2026-11-03 general election, as the Department of Elections' 2026 election calendar
// publishes it (PIPE-rules-fixtures): unaffiliated candidates' petitions circulated from 1 January
// and filed with the declaration by 1 September, and write-in declarations by 4:30 p.m. on
// 20 September; 20 September 2026 is a Sunday, so the write-in declaration is due on Monday
// 21 September (15 Del. C. § 3402(c)).
import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, AUDITOR, SENATE_A, STATE_HOUSE, TREASURER, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title: 'State of Delaware, Department of Elections, 2026 Election Calendar (Ver. 12/11/2025)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2026ElectionCalendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: '52ce2d3a1d551830d929d9354f4be55d576ae6ed110e14dde560b3f4b8071775',
} as const;

const QUOTE = 'January 1, 2026 through July 15, 2026 Persons desiring to appear on the ballot in the 2026 General Election as unaffiliated with a political party may begin to circulate petitions and have petitions executed. … September 1, 2026 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions for Statewide elective office to the State Election Commissioner, and for all other elective offices to the respective Department of Elections County Office. … September 21, 2026 at 4:30 p.m. DEADLINE for a person, for the November 3, 2026 General Election, to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices (General Assembly and county) with the respective County Office in which the election is to be held.';

export const fixture: RulesFixture = {
  state: 'DE',
  source: SOURCE,
  contests: [],
  cases: [ATTORNEY_GENERAL, TREASURER, AUDITOR, US_SENATE, US_HOUSE, SENATE_A, STATE_HOUSE].map((office) => ({
    id: `de-statewide-2026-general-${caseKey(office)}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent' as const,
        petitionOpens: '2026-01-01',
        petitionDue: '2026-09-01',
        closesOn: '2026-09-01',
      },
      {
        track: 'write_in' as const,
        closesOn: '2026-09-21',
        closesTime: '16:30',
      },
    ],
    quote: QUOTE,
  })),
};
