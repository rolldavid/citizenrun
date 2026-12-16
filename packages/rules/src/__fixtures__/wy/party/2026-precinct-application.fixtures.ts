// The 2026 window for the precinct seats alone, as the Secretary of State's application form for
// precinct committeemen and committeewomen states it: May 14 to May 29, 2026, with the county
// clerk and no fee (W.S. 22-5-208(c)).
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_APPLICATION_2026 } from './calendars.ts';
import { OFFICES } from './offices.ts';

const QUOTE =
  'Filing Period: May 14 through May 29, 2026 at 5:00 PM Filing Office: County Clerk Filing Fee: None (W.S. 22-5-208(c))';
const PARTIES = ['democratic', 'republican'] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: PRECINCT_APPLICATION_2026,
  contests: [],
  cases: OFFICES.flatMap(([name, office]) =>
    PARTIES.map((party) => ({
      id: `wy-2026-precinct-form-${name}-${party}`,
      office,
      contest: { date: '2026-08-18', kind: 'primary', party } as const,
      expect: [{ track: 'party_primary', opensOn: '2026-05-14', closesOn: '2026-05-29' }],
      quote: QUOTE,
    })),
  ),
};
