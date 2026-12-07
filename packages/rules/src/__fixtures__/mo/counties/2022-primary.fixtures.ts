// The Secretary of State's 2022 calendar: the 2022-08-02 primary election, with the first and
// last days of candidate filing for it (RSMo 115.349). One party-primary case per county office type
// of the offices elected in 2022.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { MIDTERM_OFFICES } from './offices.ts';

const ROW =
  'August 2, 2022 Primary Election July 6, 2022 February 22, 2022 March 29, 2022 May 24, 2022';

export const fixture: RulesFixture = {
  state: 'MO',
  source: CALENDAR_2022,
  contests: [],
  cases: MIDTERM_OFFICES.map((office) => ({
    id: `mo-2022-county-primary-${office.templateKey}`,
    office,
    contest: { date: '2022-08-02', kind: 'primary', party: 'republican' },
    expect: [{ track: 'party_primary', opensOn: '2022-02-22', closesOn: '2022-03-29' }],
    quote: ROW,
  })),
};
