// A statute case (D-967, D-969) for the Yazoo-Mississippi Delta Levee District's 2032 election,
// worked by hand from Laws 2025, House Bill 293, section 4; no calendar for 2032 is published.
// The primary is Tuesday, 9 March 2032; seventy-five days before is Thursday, 25 December 2031,
// Christmas Day, so the deadline moves to Friday, 26 December 2031: the rule's first roll case.
// The general's day is the one the 2024 calendar gave the district, the Tuesday after the first
// Monday in November; only the year matters to the independent's deadline.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { COAHOMA_YMD_LEVEE_COMMISSIONERS } from './offices.ts';

const PRIMARY =
  'the primary elections for that purpose shall be held on the second Tuesday in March.';
const DEADLINE =
  'The qualification deadline for such election shall be by 5:00 p.m. seventy-five (75) days before the congressional preference primary in years in which a congressional preference primary is held. If seventy-five (75) days before the congressional preference primary in years in which a congressional preference primary is held, occurs on a Saturday, Sunday or legal holiday, then the qualifying deadline shall be by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.';

const cases: readonly StatuteCase[] = [
  {
    id: 'ms-2032-primary-coahomaYmdLeveeCommissioners-party-statute',
    office: COAHOMA_YMD_LEVEE_COMMISSIONERS,
    contest: { date: '2032-03-09', kind: 'primary', party: 'democratic' },
    expect: [{ track: 'party_primary', closesOn: '2031-12-26', closesTime: '17:00' }],
    quote: `${PRIMARY} … ${DEADLINE}`,
    statute_case: true,
  },
  {
    id: 'ms-2032-general-coahomaYmdLeveeCommissioners-independent-statute',
    office: COAHOMA_YMD_LEVEE_COMMISSIONERS,
    contest: { date: '2032-11-02', kind: 'general', party: null },
    expect: [
      { track: 'independent', closesOn: '2031-12-26', closesTime: '17:00', petitionDue: '2031-12-26' },
    ],
    quote: DEADLINE,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Legislature: House Bill 293, 2025 Regular Session (as sent to the Governor)',
    url: 'https://billstatus.ls.state.ms.us/documents/2025/pdf/HB/0200-0299/HB0293SG.pdf',
    retrievedOn: '2026-12-04',
    sha256: '4b94dfa555030c776141a563c484a2d427eab35f7ba9fc0e5b7ace55093a87fa',
  },
  contests: [],
  cases,
};
