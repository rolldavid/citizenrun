// Sedgwick County's 2022 election information: the general election of Tuesday, November 8, with
// "6 Supreme Court Justices (as of 7/1/21)", "9 Court of Appeals Judges (as of 7/1/21)" and
// "District Court Judges (50 retained, 27 elected) (as of 7/1/21)" among the offices to be elected
// or retained. The retained district court judges include the 10th Judicial District's.
import type { RulesFixture } from '../../../types.ts';
import { SEDGWICK_2022, retainedYear } from './calendars.ts';
import { COURT_OF_APPEALS, JOHNSON_JUDGE, SUPREME_COURT } from './offices.ts';

const GENERAL = 'GENERAL ELECTION | Tuesday, November 8';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SEDGWICK_2022,
  contests: [SUPREME_COURT, COURT_OF_APPEALS, JOHNSON_JUDGE].map((office) => ({
    id: `ks-2022-${office.templateKey}-retention`,
    office,
    year: 2022,
    expect: retainedYear('2022-11-08'),
    quote: GENERAL,
  })),
  cases: [],
};
