// The 2026 regular municipal election of the Town of Lyons, a statutory town, as the Town's
// elections page dates it (C.R.S. 31-1-101(10)): the mayor and the six trustees (31-4-301).
import type { RulesFixture } from '../../../types.ts';
import { regularElection } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Town of Lyons: Elections',
    url: 'https://www.townoflyons.com/330/Elections',
    retrievedOn: '2026-12-07',
    sha256: '822d78bb3283fac280f832ad45cdeadc47213c7d7c651b99a9afd6a92b20a192',
  },
  contests: regularElection(
    'co-2026-lyons',
    ['town-mayor-5', 'town-trustees-5'],
    { date: '2026-04-07', kind: 'general', party: null },
    'The Town of Lyons held a municipal election on April 7, 2026, for the offices of the mayor and six trustee seats.',
  ),
  cases: [],
};
