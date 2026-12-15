// No election of Water District No. 1 of Johnson County in 2024: the Johnson County Election
// Office's page for the November 5, 2024 general election lists the contests on the ballot, and the
// water district board is not among them (its members are elected in odd-numbered years).
import type { RulesFixture } from '../../../types.ts';
import { WATER_ONE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'November 5, 2024 General Election (Johnson County Election Office)',
    url: 'https://www.jocoelection.org/events-elections/november-5-2024-general-election',
    retrievedOn: '2026-12-15',
    sha256: '63bfd03fb1ad1f1302bf38543a265de7942de979fce0bbc526434b1d1bc519cd',
  },
  contests: [
    {
      id: 'ks-2024-water-one-contests',
      office: WATER_ONE_BOARD,
      year: 2024,
      expect: [],
      quote: 'The following contests were on the November 2024 general election ballot:',
    },
  ],
  cases: [],
};
