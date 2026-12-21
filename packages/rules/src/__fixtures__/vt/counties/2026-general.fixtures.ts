// The county offices' independent candidates for the 2026-11-03 general election, as the Secretary
// of State's 2026 independent petition and consent forms for statewide, General Assembly and county
// candidates publish the first and last filing days.
import type { RulesFixture } from '../../../types.ts';
import { INDEPENDENT_FORMS_2026 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'VERMONT GENERAL ELECTION NOVEMBER 3, 2026 Consent of Candidate Form (Independent Statewide, General Assembly & County Candidates) … File no sooner than MONDAY, APRIL 27, 2026. File no later than 5:00 p.m. on THURSDAY, AUGUST 6, 2026.';

export const fixture: RulesFixture = {
  state: 'VT',
  source: INDEPENDENT_FORMS_2026,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `vt-2026-general-${office.officeTypeId}`,
    office,
    contest: { date: '2026-11-03', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2026-04-27',
        closesOn: '2026-08-06',
        closesTime: '17:00',
        petitionDue: '2026-08-06',
      },
    ],
    quote: QUOTE,
  })),
};
