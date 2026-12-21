// The county offices' major party primary petitions for the 2026-08-11 primary, as the Secretary
// of State's 2026 petition and consent forms for statewide, General Assembly and county candidates
// publish the first and last filing days.
import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_FORMS_2026 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'VERMONT PRIMARY ELECTION AUGUST 11, 2026 Consent of Candidate Form (Major Party Statewide, General Assembly & County Candidates) … File no sooner than MONDAY, APRIL 27, 2026. File no later than 5:00 p.m. on THURSDAY, MAY 28, 2026.';

export const fixture: RulesFixture = {
  state: 'VT',
  source: PRIMARY_FORMS_2026,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `vt-2026-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2026-08-11', kind: 'primary' as const, party: 'progressive' },
    expect: [
      {
        track: 'party_primary' as const,
        opensOn: '2026-04-27',
        closesOn: '2026-05-28',
        closesTime: '17:00',
        petitionDue: '2026-05-28',
      },
    ],
    quote: QUOTE,
  })),
};
