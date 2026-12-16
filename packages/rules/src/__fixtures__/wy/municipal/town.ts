// A May town election of W.S. 22-23-202(a)(iii) as one of the Secretary of State's calendars lists
// it: one general contest on the Tuesday next following the first Monday in May.
import type { RulesFixture } from '../../../types.ts';
import { PINEDALE_COUNCIL } from './offices.ts';

type FixtureContest = RulesFixture['contests'][number];

export function townElection(year: number, date: string, quote: string): FixtureContest {
  return {
    id: `wy-${String(year)}-town-election-pinedale-council`,
    office: PINEDALE_COUNCIL,
    year,
    expect: [{ date, kind: 'general', party: null }],
    quote,
  };
}
