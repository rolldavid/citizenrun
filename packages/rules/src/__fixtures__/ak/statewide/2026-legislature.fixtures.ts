import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SOURCE_2026_LEGISLATURE, cases, contestsOf, cycle } from './offices.ts';

// The Division of Elections' 2026 packet for State Senator or Representative: the declaration by
// 5:00 p.m. on Monday, 1 June 2026, the withdrawal by Saturday, 27 June, the top-four primary on
// 18 August and the general on 3 November. The packet's declaration is the one every candidate
// files, registered with a party or with none (AS 15.25.030(a)(5)), so a candidate registered with
// no party files the same declaration by the same day.
const QUOTE_DAYS =
  'Tues., 08/18/26 PRIMARY ELECTION DAY. AS 15.25.020 | Tues., 11/03/26 GENERAL ELECTION DAY. AS 15.15.020';
const QUOTE_DECLARATION =
  'File completed forms no later than 5:00 p.m. on the filing deadline, Monday, JUNE 1, 2026. | Sat., 06/27/26 Last day for candidates to withdraw their names from Primary Election ballot.';
const DECLARATION = {
  track: 'nonpartisan',
  closesOn: '2026-06-01',
  closesTime: '17:00',
  withdrawalDeadline: '2026-06-27',
} as const;
const PRIMARY = { date: '2026-08-18', kind: 'primary', party: null } as const;
const HOUSE = [['house', REPRESENTATIVE]] as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: SOURCE_2026_LEGISLATURE,
  contests: contestsOf(2026, HOUSE, cycle('2026-08-18', '2026-11-03'), QUOTE_DAYS),
  cases: [
    ...cases(2026, PRIMARY, HOUSE, 'declaration', DECLARATION, QUOTE_DECLARATION),
    // The independent filer under the top-four primary: a candidate registered with no party.
    ...cases(2026, PRIMARY, HOUSE, 'no-party-declaration', DECLARATION, QUOTE_DECLARATION),
  ],
};
