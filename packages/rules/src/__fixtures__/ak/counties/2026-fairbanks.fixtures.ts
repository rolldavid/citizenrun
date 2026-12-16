// The Fairbanks North Star Borough's October 6, 2026 regular election, on AS 29.26.040's day, as the
// Borough Clerk's election information page publishes it (PIPE-rules-fixtures rule 6). The
// borough's filing period is set by its own code, which was not read, so no case is fixtured.
import type { RulesFixture } from '../../../types.ts';
import { FAIRBANKS_ASSEMBLY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'Fairbanks North Star Borough, Borough Clerk, Election Information',
    url: 'https://www.fnsb.gov/269/Election-Information',
    retrievedOn: '2026-12-15',
    sha256: '7573302d8af3c0012fe56c449d06bea02832588bc76c67d20efa93e3503c6735',
  },
  contests: [
    {
      id: 'ak-2026-fairbanks-assembly-contests',
      office: FAIRBANKS_ASSEMBLY,
      year: 2026,
      expect: [{ date: '2026-10-06', kind: 'general', party: null }],
      quote:
        'Municipal elections are conducted each year on the first Tuesday in October. | Tuesday, October 6, 2026 Polls Open from 7:00 a.m. to',
    },
  ],
  cases: [],
};
