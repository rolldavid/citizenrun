// Statute cases (D-967, D-969) for the Superintendent of Public Instruction after 2028, worked by
// hand from Idaho Code 34-601, 34-704(2), 34-702A(2), 34-708(2) and 34-116; no calendar for those
// years is published, and the 2028 window is not written. The office is up every fourth year
// (Const. art. IV, § 1): 2030 and 2034.
//
// The primary is the third Tuesday in May: Tuesday 21 May 2030 and Tuesday 16 May 2034. The
// declaration window runs from the thirteenth Monday before it (85 days) to the twelfth Friday
// (81 days): Monday 25 February to Friday 1 March 2030; in 2034 the thirteenth Monday is Monday 20
// February, Washington's Birthday (73-108), so the filing opens on the day following, Tuesday 21
// February (34-116), and closes on Friday 24 February. Write-in declarations are due on the
// eleventh Friday before the primary (74 days): Friday 8 March 2030 and Friday 3 March 2034.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SUPERINTENDENT } from './offices.ts';

const WINDOW =
  '(2) Each political party candidate for federal, state, or legislative district office shall file a declaration of candidacy with the secretary of state’s office between 8:00 a.m. on the thirteenth Monday before the primary election and 5:00 p.m. on the twelfth Friday before the primary election.';
const FOLLOWING =
  'if the time for any act to be done shall fall on Sunday, Saturday or a legal holiday, such act shall be done upon the day following such Sunday, Saturday or legal holiday.';
const WRITE_IN =
  '(2) The declaration of intent for write-in candidates for federal, state, or legislative district offices shall be filed with the secretary of state no later than 5:00 p.m. on the eleventh Friday before the primary election.';
const INDEPENDENT =
  'each such candidate must file with the proper officer as provided by section 34-705 , Idaho Code, a declaration of candidacy as an independent candidate, during the period specified in section 34-704 , Idaho Code.';

function cycle(
  year: number,
  primary: string,
  general: string,
  opens: string,
  closes: string,
  writeIn: string,
  rolled: boolean,
): readonly StatuteCase[] {
  const window = rolled ? `${WINDOW} … ${FOLLOWING}` : WINDOW;
  return [
    {
      id: `id-${String(year)}-superintendent-declaration-statute`,
      office: SUPERINTENDENT,
      contest: { date: primary, kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: opens, closesOn: closes, closesTime: '17:00' },
        { track: 'write_in', closesOn: writeIn, closesTime: '17:00' },
      ],
      quote: `${window} … ${WRITE_IN}`,
      statute_case: true,
    },
    {
      id: `id-${String(year)}-superintendent-independent-statute`,
      office: SUPERINTENDENT,
      contest: { date: general, kind: 'general', party: null },
      expect: [
        { track: 'independent', opensOn: opens, closesOn: closes, petitionDue: closes },
        { track: 'write_in', closesOn: writeIn },
      ],
      quote: `${INDEPENDENT} … ${window} … ${WRITE_IN}`,
      statute_case: true,
    },
  ];
}

const cases: readonly StatuteCase[] = [
  ...cycle(2030, '2030-05-21', '2030-11-05', '2030-02-25', '2030-03-01', '2030-03-08', false),
  ...cycle(2034, '2034-05-16', '2034-11-07', '2034-02-21', '2034-02-24', '2034-03-03', true),
];

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Code § 34-704, Declaration of candidacy',
    url: 'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH7/SECT34-704/',
    retrievedOn: '2026-12-07',
    sha256: '1fb5419ad721729e08e67c603f5506f9b6ccbba8d22061fbb24b2040c38dff9e',
  },
  contests: [],
  cases,
};
