import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2026_CANVASS, YEAR_2026, contestsOf, cycle } from './offices.ts';

// The Secretary of State's release of 1 September 2026: the primary of 4 August and the general of
// 3 November.
const QUOTE =
  'TOPEKA – Today, the State Board of Canvassers certified the results of the Kansas primary election held on August 4. The official results are now posted on VoteKansas.gov. The board, comprised of the Secretary of State, Governor, and Attorney General, reviewed the results as submitted and certified by each of Kansas’ 105 counties. Kansas Secretary of State Scott Schwab said 650,383 voters cast a ballot in this year’s primary election. This marks the second-highest primary election turnout in Kansas history, trailing only 2022, when 922,321 votes were cast. “Today’s certification reflects the hard work and dedication of election officials across Kansas,” Schwab said. “I am grateful to the 105 counties and the thousands of election workers who administered this election and ensured the results were accurately reported.” Other facts about the election include: 49,139 mail-in ballots returned out of the 64,070 ballots that were sent to Kansas voters. 223,714 ballots were cast in advance. A close-race audit was conducted in Kansas House District 42, Republican primary. The outcome of the race was unchanged by the results of the close-race audit. A hand recount of the constitutional amendment was conducted in 56 precincts within Sedgwick County. Schwab said county election professionals are already preparing for the November 3 general election.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2026_CANVASS,
  contests: contestsOf(2026, YEAR_2026, cycle('2026-08-04', '2026-11-03'), QUOTE),
  cases: [],
};
