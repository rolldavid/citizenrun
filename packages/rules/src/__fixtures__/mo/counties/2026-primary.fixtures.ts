// The Secretary of State's 2026 calendar: the 2026-08-04 primary election, with the first and
// last days of candidate filing for it (RSMo 115.349). One party-primary case per county office type
// of the offices elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { MIDTERM_OFFICES } from './offices.ts';

const ROW =
  'August 4, 2026 Primary Election July 8, 2026 February 24, 2026 March 31, 2026 May 26, 2026';

export const fixture: RulesFixture = {
  state: 'MO',
  source: CALENDAR_2026,
  contests: [],
  cases: MIDTERM_OFFICES.map((office) => ({
    id: `mo-2026-county-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-08-04', kind: 'primary', party: 'republican' },
    expect: [{ track: 'party_primary', opensOn: '2026-02-24', closesOn: '2026-03-31' }],
    quote: ROW,
  })),
};
