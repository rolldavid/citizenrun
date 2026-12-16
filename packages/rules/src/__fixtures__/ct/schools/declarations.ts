// The roll declarations of Connecticut's school and education rules (PIPE-rules-fixtures rule 5),
// one per track set and track the fixtures exercise: the Secretary of the State's 2021, 2023 and 2025
// municipal election calendars give three contest years for each.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTISAN = 'ct_school_partisan';

const PRIMARY_NEVER =
  'The municipal primary is held on the fifty-sixth day before the election (Conn. Gen. Stat. s. 9-423(b)), the Tuesday after the first Monday in November (2 to 8 November), so on a Tuesday from 7 to 13 September, moved a week when it is the Tuesday after Labor Day (s. 9-376(a)(2)): 7 to 15 September. The primary petition is due on the thirty-fourth day before it (s. 9-405(a)(1)), a Wednesday from 4 to 12 August. No legal holiday falls from 4 to 12 August in any year, observed days included: s. 9-2 moves no date.';

const NOMINATING_NEVER =
  'The nominating petition is due with the town clerk on the ninetieth day before the municipal election (Conn. Gen. Stat. s. 9-453i(a)), the Tuesday after the first Monday in November (2 to 8 November), so on a Wednesday from 4 to 10 August. No legal holiday falls from 4 to 10 August in any year, observed days included: s. 9-2 moves no date.';

const WRITE_IN_NOT_YET =
  'Until early voting began (Conn. Gen. Stat. s. 9-163aa: regular elections held on or after 1 April 2024) the write-in registration closed on the fourteenth day before the election (s. 9-373a, rev. 2023), a Tuesday from 19 to 25 October; since then it closes on the fourteenth day before early voting commences, the fifteenth day before the election, so on the twenty-ninth day before it, a Monday from 4 to 10 October. Columbus Day (the second Monday in October, 8 to 14 October) can fall on it, and s. 9-2 then makes the last day the day following. The calendars of 2021, 2023 and 2025 show no moved date. The first municipal election year after 2028 in which it falls on Columbus Day is 2029: the election is 6 November, the twenty-ninth day before it is Monday 8 October, the second Monday of October 2029, so the last day is Tuesday 9 October.';

export const CT_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ct.ct_school_partisan.party_primary',
    trackSet: PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PRIMARY_NEVER },
  },
  {
    id: 'ct.ct_school_partisan.independent',
    trackSet: PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NOMINATING_NEVER },
  },
  {
    id: 'ct.ct_school_partisan.write_in',
    trackSet: PARTISAN,
    track: 'write_in',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2021, 2023, 2025],
      rollCase: { year: 2029, field: 'closesOn', unrolled: '2029-10-08', expected: '2029-10-09' },
      reason: WRITE_IN_NOT_YET,
    },
  },
];
