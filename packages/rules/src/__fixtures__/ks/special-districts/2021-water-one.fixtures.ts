// The 2021 election of Water District No. 1 of Johnson County's positions 3, 4 and 5, from the
// Johnson County Election Office's official final results of the November 2, 2021 general election.
// The report states the election, not the filing deadline: the 2021 declaration is a statute case
// (2021-water-one-statute.fixtures.ts).
import type { RulesFixture } from '../../../types.ts';
import { WATER_ONE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title:
      'November 2, 2021 General Election, Official Final Results (Johnson County Election Office)',
    url: 'https://www.jocoelection.org/sites/default/files/2022-05/november_2_2021_general_election_-_official_final_results.pdf',
    retrievedOn: '2026-12-15',
    sha256: '25fc453693284b98d44656591f452a8c8c1e7399e6b97b620981a61d49ccbe59',
  },
  contests: [
    {
      id: 'ks-2021-water-one-contests',
      office: WATER_ONE_BOARD,
      year: 2021,
      expect: [{ date: '2021-11-02', kind: 'general', party: null }],
      quote:
        'Summary Results Report Official Final Results 2021 General Election November 2, 2021 Johnson County … Water District No. 1 Position 3',
    },
  ],
  cases: [],
};
