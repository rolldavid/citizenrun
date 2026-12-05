// The June 7, 2022 Mississippi Levee District general election and its June 28 runoff.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { SHARKEY_LEVEE_COMMISSIONER, WASHINGTON_LEVEE_COMMISSIONERS } from './offices.ts';

const GENERAL =
  'Mississippi Levee Commissioners General Election. Bolivar, Humphreys, Sharkey & Washington counties (General Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; and 2010, Ch. 438)';
const RUNOFF =
  'MS Levee District Runoff Election (if required) (Gen. Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317), Bolivar, Humphreys, Sharkey, & Washington County';

const EXPECT: readonly ContestRef[] = [
  { date: '2022-06-07', kind: 'general', party: null },
  { date: '2022-06-28', kind: 'general_runoff', party: null },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2022 Elections Calendar (amended 11/02/2022)',
    url: 'https://www.sos.ms.gov/content/documents/elections/2022%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '8c09a63cdf29730caf42ffe7c45958cea3a22747348b6860947678a38c9c25aa',
  },
  contests: [
    {
      id: 'ms-2022-contests-washingtonLeveeCommissioners',
      office: WASHINGTON_LEVEE_COMMISSIONERS,
      year: 2022,
      expect: EXPECT,
      quote: `${GENERAL} … ${RUNOFF}`,
    },
    {
      id: 'ms-2022-contests-sharkeyLeveeCommissioner',
      office: SHARKEY_LEVEE_COMMISSIONER,
      year: 2022,
      expect: EXPECT,
      quote: `${GENERAL} … ${RUNOFF}`,
    },
  ],
  cases: [],
};
