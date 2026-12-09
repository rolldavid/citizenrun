// The June 11, 2024 primary as the Secretary of State's 2024 Campaign Guide publishes its filing
// period: Monday, March 4 to 5 p.m. on Friday, March 15, NRS 293.177(1)(b). The Legislature was
// elected in 2024; the executive officers were not.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2024 } from './calendars.ts';
import { legislatorsOf } from './offices.ts';

const PRIMARY = { date: '2024-06-11', kind: 'primary', party: 'republican' } as const;
export const QUOTE_2024 =
  'The first day of candidate filing for non-judicial candidates is Monday, March 4, 2024. The last day to file is no later than 5 p.m., Friday, March 15, 2024.';

export const fixture: RulesFixture = {
  state: 'NV',
  source: GUIDE_2024,
  contests: [],
  cases: legislatorsOf(2024).map(([name, office]) => ({
    id: `nv-2024-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-03-04',
        closesOn: '2024-03-15',
        closesTime: '17:00',
      },
    ],
    quote: QUOTE_2024,
  })),
};
