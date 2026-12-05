// The June 2, 2026 Mississippi Levee District general election and its June 23 runoff, and the
// petition deadline the calendar moves to Monday, May 4.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { SHARKEY_LEVEE_COMMISSIONER, WASHINGTON_LEVEE_COMMISSIONERS } from './offices.ts';

const GENERAL =
  '2nd Mississippi Levee Board General Election. Bolivar, Humphreys, Sharkey & Washington counties (General Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; and 2010, Ch. 438).';
const RUNOFF =
  '23rd MS Levee District Runoff Election (if required) (Gen. Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; 2010, Ch. 438), Bolivar, Humphreys, Sharkey, & Washington County.';

const DEADLINE = '4th Qualifying Deadline, 5:00 p.m.: Mississippi Levee Commissioners.';

const EXPECT: readonly ContestRef[] = [
  { date: '2026-06-02', kind: 'general', party: null },
  { date: '2026-06-23', kind: 'general_runoff', party: null },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2026 Elections Calendar (last revised 9/8/2026)',
    url: 'https://www.sos.ms.gov/content/documents/elections/2026%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'f8a705a969025d4a248146f6ccbdd0e9f628ee16b1819afbc20ce218ddecf8e9',
  },
  contests: [
    {
      id: 'ms-2026-contests-washingtonLeveeCommissioners',
      office: WASHINGTON_LEVEE_COMMISSIONERS,
      year: 2026,
      expect: EXPECT,
      quote: `${GENERAL} … ${RUNOFF}`,
    },
    {
      id: 'ms-2026-contests-sharkeyLeveeCommissioner',
      office: SHARKEY_LEVEE_COMMISSIONER,
      year: 2026,
      expect: EXPECT,
      quote: `${GENERAL} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ms-2026-general-washingtonLeveeCommissioners-independent',
      office: WASHINGTON_LEVEE_COMMISSIONERS,
      contest: { date: '2026-06-02', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-05-04' }],
      quote: `MAY … ${DEADLINE}`,
    },
  ],
};
