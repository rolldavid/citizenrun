// The 2022 regular municipal election of the Town of Wellington, a statutory town, as the Town's
// elections page dates it (C.R.S. 31-1-101(10): the first Tuesday of April in each even year).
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
    'co-2022-wellington',
    ['town-mayor-8', 'town-trustees-8'],
    { date: '2022-04-05', kind: 'general', party: null },
    'The Office of the Town Clerk received a total of 2,095 ballots by 7 p.m. on Election Day, April 5, 2022. There were three Trustee seats and the Mayor seat up for election.',
  ),
  cases: [],
};
