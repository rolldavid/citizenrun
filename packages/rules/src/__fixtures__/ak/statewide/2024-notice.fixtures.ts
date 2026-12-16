import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SOURCE_2024_NOTICE, cases } from './offices.ts';

// The Division of Elections' notice of 30 May 2024: the deadline stayed on Saturday, 1 June 2024,
// at 5:00 p.m., with the offices open that day. The primary of 20 August is the date of the
// Division's "Offices up for election in 2024" (2024-offices).
const QUOTE =
  'Saturday June 1, 2024, is the filing deadline for State and Statewide offices. Division of Elections offices will be open and staffed on June 1st so that candidates can file on the day of the deadline. Filings received after the deadline of 5:00 pm on June 1, 2024, will not be certified.';

export const fixture: RulesFixture = {
  state: 'AK',
  source: SOURCE_2024_NOTICE,
  contests: [],
  cases: cases(
    2024,
    { date: '2024-08-20', kind: 'primary', party: null },
    [['house-notice', REPRESENTATIVE]],
    'declaration',
    { track: 'nonpartisan', closesOn: '2024-06-01', closesTime: '17:00' },
    QUOTE,
  ),
};
