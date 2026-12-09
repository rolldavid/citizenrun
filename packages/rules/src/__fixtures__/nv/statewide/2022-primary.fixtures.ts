// The June 14, 2022 primary as the Secretary of State's 2022 Campaign Guide publishes its filing
// period: Monday, March 7 (the first Monday in March) to 5 p.m. on Friday, March 18 (the second
// Friday after it), NRS 293.177(1)(b). The executive officers and the Legislature were elected.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2022 } from './calendars.ts';
import { EXECUTIVES, legislatorsOf } from './offices.ts';

const PRIMARY = { date: '2022-06-14', kind: 'primary', party: 'democratic' } as const;
export const QUOTE_2022 =
  'The first day of candidate filing for judicial AND non-judicial candidates is Monday, March 7, 2022. The last day to file is no later than 5 p.m., Friday, March 18, 2022.';

export const fixture: RulesFixture = {
  state: 'NV',
  source: GUIDE_2022,
  contests: [],
  cases: [...EXECUTIVES, ...legislatorsOf(2022)].map(([name, office]) => ({
    id: `nv-2022-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-03-07',
        closesOn: '2022-03-18',
        closesTime: '17:00',
      },
    ],
    quote: QUOTE_2022,
  })),
};
