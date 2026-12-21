// The roll declarations of Connecticut's municipal rules (PIPE-rules-fixtures rule 5), one per track
// set and track the fixtures exercise: the Secretary of the State's November municipal calendars of
// 2021, 2023 and 2025, its May municipal calendars of 2021, 2023, 2025 and 2027, and its state
// election calendars of 2022, 2024 and 2026.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTISAN = 'ct_muni_partisan';
const REGISTRAR = 'ct_muni_registrar';

const PRIMARY_NEVER =
  'The primary petition for a municipal office is due on the thirty-fourth day before the primary (Conn. Gen. Stat. s. 9-405(a)(1)), held on the fifty-sixth day before the election (s. 9-423(b)) or a week later after Labor Day (s. 9-376(a)(2)). For the November election (2 to 8 November) the primary is a Tuesday from 7 to 13 September (or 14 to 15 September when moved), so the petition is due on a Wednesday from 4 to 12 August; for the May election (the first Monday of May, 1 to 7 May) the primary is a Monday from 6 to 12 March, so the petition is due on a Tuesday from 31 January to 6 February. No legal holiday of s. 1-4 or the federal list falls in those weeks on those weekdays, observed days included: s. 9-2 moves no date.';

const NOMINATING_NEVER =
  'The nominating petition is due at the town clerk on the ninetieth day before the regular election (Conn. Gen. Stat. s. 9-453i(a)): for the November municipal election (2 to 8 November) a Wednesday from 4 to 10 August, and for the May election (1 to 7 May) a Tuesday from 31 January to 6 February. No legal holiday of s. 1-4 or the federal list falls on those days, observed days included: s. 9-2 moves no date.';

const REGISTRAR_PRIMARY_NEVER =
  'The primary petition for a municipal office voted on at the state election is due on the sixty-third day before the primary (Conn. Gen. Stat. s. 9-405(a)(2)), held on the second Tuesday in August (s. 9-423(a), 8 to 14 August), so the day is a Tuesday from 6 to 12 June. The legal holidays of s. 1-4 that can be a Tuesday are fixed-date days (1 January, 12 February, 19 June, 4 July, 11 November, 25 December); none falls from 6 to 12 June: s. 9-2 moves no date.';

const REGISTRAR_NOMINATING_NEVER =
  'The nominating petition is due on the ninetieth day before the state election (Conn. Gen. Stat. s. 9-453i(a)), the Tuesday after the first Monday in November (2 to 8 November), so the day is a Wednesday from 4 to 10 August. No legal holiday of s. 1-4 falls from 4 to 10 August in any year, observed days included: s. 9-2 moves no date.';

const REGISTRAR_WRITE_IN_NOT_YET =
  'Until 31 December 2023 the write-in registration closed on the fourteenth day before the election (Conn. Gen. Stat. s. 9-373a, rev. 2023), a Tuesday from 19 to 25 October; since P.A. 23-5 (in force January 1, 2024 under P.A. 23-204) it closes on the fourteenth day before early voting commences, which s. 9-163aa fixes on the fifteenth day before the election, so on the twenty-ninth day before it, a Monday from 4 to 10 October. Columbus Day (s. 1-4, the second Monday in October, 8 to 14 October) can fall on it, and s. 9-2 then makes the last day the day following. The calendars of 2022, 2024 and 2026 show no moved date. The first year after 2028 in which it falls on Columbus Day is 2034: the election is 7 November, the twenty-ninth day before it is Monday 9 October, the second Monday of October 2034, so the last day is Tuesday 10 October.';

export const CT_MUNICIPAL_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ct.ct_muni_partisan.party_primary',
    trackSet: PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PRIMARY_NEVER },
  },
  {
    id: 'ct.ct_muni_partisan.independent',
    trackSet: PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NOMINATING_NEVER },
  },
  {
    // The May 3, 2027 calendar moves the last day from Sunday, April 4 (the fourteenth day before
    // early voting starts on Sunday, April 18) to Monday, April 5, citing s. 9-2.
    id: 'ct.ct_muni_partisan.write_in',
    trackSet: PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'ct-municipal-2027-may-general-union-first-selectman',
      field: 'closesOn',
      unrolled: '2027-04-04',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ct.ct_muni_registrar.party_primary',
    trackSet: REGISTRAR,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: REGISTRAR_PRIMARY_NEVER },
  },
  {
    id: 'ct.ct_muni_registrar.independent',
    trackSet: REGISTRAR,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: REGISTRAR_NOMINATING_NEVER,
    },
  },
  {
    id: 'ct.ct_muni_registrar.write_in',
    trackSet: REGISTRAR,
    track: 'write_in',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-10-09', expected: '2034-10-10' },
      reason: REGISTRAR_WRITE_IN_NOT_YET,
    },
  },
];
