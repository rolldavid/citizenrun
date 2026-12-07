// The 2024 regular municipal election of the Town of Wellington, a statutory town, as the Town's
// elections page dates it (C.R.S. 31-1-101(10)). The page names only trustee seats as up that year:
// the Town's own terms of office are a local exception to 31-4-301(2) (D-330).
import type { RulesFixture } from '../../../types.ts';
import { regularElection } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Town of Wellington: Elections',
    url: 'https://www.wellingtoncolorado.gov/458/Elections',
    retrievedOn: '2026-12-07',
    sha256: 'f30ea417e61ce9c4e556a670a670264c524e7f54ddc678c9e8e6afbf0d72dbf2',
  },
  contests: regularElection(
    'co-2024-wellington',
    ['town-trustees-8'],
    { date: '2024-04-02', kind: 'general', party: null },
    "The Town Clerk's Office received a total of 1,989 ballots by 7 p.m. on Election Day, April 2, 2024. There were three Trustee seats up for election.",
  ),
  cases: [],
};
