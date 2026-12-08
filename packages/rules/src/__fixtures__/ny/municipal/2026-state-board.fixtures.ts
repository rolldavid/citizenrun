// The State Board of Elections' 2026 Political Calendar: the primary and general election and the
// designating, opportunity to ballot and independent petition dates, for the town offices' first
// even-year election, with the one-time designating window of 2026.
import type { RulesFixture } from '../../../types.ts';
import { SB_2026, STATE_BOARD_2026 } from '../state-board-calendars.ts';
import { partisanCases, partisanContests } from './offices.ts';

const DATES = {
  primary: '2026-06-23',
  general: '2026-11-03',
  designatingSigning: '2026-02-24',
  designatingOpens: '2026-03-30',
  designatingCloses: '2026-04-06',
  otbSigning: '2026-03-21',
  otbCloses: '2026-04-09',
  independentSigning: '2026-04-14',
  independentOpens: '2026-05-19',
  independentCloses: '2026-05-26',
} as const;

const QUOTES = {
  elections: SB_2026.elections,
  designating: SB_2026.designating,
  otb: SB_2026.otb,
  independent: SB_2026.independent,
} as const;

const TAG = 'muni-state-board';

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2026,
  contests: partisanContests(2026, DATES, QUOTES.elections, ['townSupervisor'], TAG),
  cases: partisanCases(2026, DATES, QUOTES, ['townSupervisor', 'townClerk'], TAG),
};
