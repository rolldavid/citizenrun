// A statute case (D-967, D-969) for the 2021 declaration of a Water District No. 1 of Johnson
// County candidate, worked by hand from K.S.A. 19-3507(b) and 25-21a03(b): no publication in reach
// states the 2021 deadline for the board. June 1, 2021 is a Tuesday, so the declaration is due by
// noon that day, and no candidate may withdraw after it; the election is the Tuesday following the
// first Monday in November, November 2, 2021 (K.S.A. 19-3505(c)).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { WATER_ONE_BOARD } from './offices.ts';
import { DECLARATION_QUOTE, KSA_25_21A03 } from './statute.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'ks-2021-water-one-declaration-statute',
    office: WATER_ONE_BOARD,
    contest: { date: '2021-11-02', kind: 'general', party: null },
    expect: [
      {
        track: 'nonpartisan',
        closesOn: '2021-06-01',
        closesTime: '12:00',
        withdrawalDeadline: '2021-06-01',
      },
    ],
    quote: DECLARATION_QUOTE,
    statute_case: true,
  },
];

export const fixture: RulesFixture = { state: 'KS', source: KSA_25_21A03, contests: [], cases };
