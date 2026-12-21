// Statute cases (D-967, D-969) for the Superintendent of Public Instruction's 2030 election, worked
// by hand from W.S. 22-2-104, 22-2-110, 22-5-209 and 22-5-307; no calendar for 2030 is published,
// and the 2028 window is not written. August 1, 2030 is a Thursday, so the third Monday in August
// is the 19th and the primary Tuesday, August 20; 96 days before it is Thursday, May 16, and 81
// days before it Friday, May 31. November 1, 2030 is a Friday, so the first Monday in November is
// the 4th and the general Tuesday, November 5; seventy-one days before it is Monday, August 26.
// W.S. 8-4-101 names no holiday on any of those days.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { ELECTION_CODE } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'wy-2030-primary-superintendent-application-statute',
    office: SUPERINTENDENT,
    contest: { date: '2030-08-20', kind: 'primary', party: 'republican' },
    expect: [{ track: 'party_primary', opensOn: '2030-05-16', closesOn: '2030-05-31' }],
    quote:
      'An application for nomination shall be filed not more than ninety-six (96) days and not later than eighty-one (81) days next preceding the primary election.',
    statute_case: true,
  },
  {
    id: 'wy-2030-general-superintendent-independent-statute',
    office: SUPERINTENDENT,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2030-08-26' }],
    quote:
      'Petitions filed with the secretary of state and with the county clerk shall be filed not less than seventy (70) days before a general election.',
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'WY',
  source: ELECTION_CODE,
  contests: [],
  cases,
};
