// The Secretary of State's 2024 calendar: the 2024-08-06 primary election, with the first and
// last days of candidate filing for it (RSMo 115.349). One party-primary case per county office type
// of the offices elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { PRESIDENTIAL_OFFICES } from './offices.ts';

const ROW =
  'August 6, 2024 Primary Election July 10, 2024 February 27, 2024 March 26, 2024 May 28, 2024';

export const fixture: RulesFixture = {
  state: 'MO',
  source: CALENDAR_2024,
  contests: [],
  cases: PRESIDENTIAL_OFFICES.map((office) => ({
    id: `mo-2024-county-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-08-06', kind: 'primary', party: 'republican' },
    expect: [{ track: 'party_primary', opensOn: '2024-02-27', closesOn: '2024-03-26' }],
    quote: ROW,
  })),
};
