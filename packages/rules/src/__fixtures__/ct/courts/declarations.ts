// The roll declarations of Connecticut's courts rules (PIPE-rules-fixtures rule 5), one per track
// set and track the fixtures exercise: the Secretary of the State's 2018, 2022 and 2026 state
// election calendars, the three in which the judges of probate were elected, give three contest
// years for each.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const DISTRICT = 'ct_court_probate_district';
const TOWN = 'ct_court_probate_town';

const PRIMARY_NEVER =
  'The primary petition is due on the sixty-third day before the primary (Conn. Gen. Stat. ss. 9-400(b) and 9-405(a)(2)), which is held on the second Tuesday in August (s. 9-423(a), 8 to 14 August), so the day is a Tuesday from 6 to 12 June. The legal holidays of s. 1-4 that can be a Tuesday are fixed-date days (1 January, 12 February, 19 June, 4 July, 11 November, 25 December); none falls from 6 to 12 June, their Saturday and Sunday rules give a Friday or a Monday, and the other holidays are Mondays: s. 9-2 moves no date.';

const NOMINATING_NEVER =
  'The nominating petition is due on the ninetieth day before the state election (Conn. Gen. Stat. s. 9-453i(a)), the Tuesday after the first Monday in November (2 to 8 November), so the day is a Wednesday from 4 to 10 August. No legal holiday of s. 1-4 falls from 4 to 10 August in any year, observed days included: s. 9-2 moves no date.';

const WRITE_IN_NOT_YET =
  'Until 2023 the write-in registration closed on the fourteenth day before the election (Conn. Gen. Stat. s. 9-373a, rev. 2023), a Tuesday from 19 to 25 October; from 2024 (P.A. 23-5 as P.A. 23-204 dated it) it closes on the fourteenth day before early voting commences, which s. 9-163aa fixes on the fifteenth day before the election, so on the twenty-ninth day before it, a Monday from 4 to 10 October. Columbus Day (s. 1-4, the second Monday in October, 8 to 14 October) can fall on it, and s. 9-2 then makes the last day the day following. The calendars of 2018, 2022 and 2026 show no moved date. The judges are elected in 2030 (the twenty-ninth day before 5 November is Monday 7 October, Columbus Day being 14 October) and in 2034, when the election is 7 November and the twenty-ninth day before it is Monday 9 October, the second Monday of October 2034, so the last day is Tuesday 10 October.';

const never = (reason: string) => ({
  never: true as const,
  fields: ['closesOn' as const, 'petitionDue' as const],
  reason,
});

const writeIn = (trackSet: string, id: string): RuleDeclaration => ({
  id,
  trackSet,
  track: 'write_in',
  rolled: {
    published: false,
    fields: [{ field: 'closesOn', weekday: null }],
    direction: 'next_business_day',
    searchedYears: [2018, 2022, 2026],
    rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-10-09', expected: '2034-10-10' },
    reason: WRITE_IN_NOT_YET,
  },
});

export const CT_COURTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ct.ct_court_probate_district.party_primary',
    trackSet: DISTRICT,
    track: 'party_primary',
    rolled: never(PRIMARY_NEVER),
  },
  {
    id: 'ct.ct_court_probate_district.independent',
    trackSet: DISTRICT,
    track: 'independent',
    rolled: never(NOMINATING_NEVER),
  },
  writeIn(DISTRICT, 'ct.ct_court_probate_district.write_in'),
  {
    id: 'ct.ct_court_probate_town.party_primary',
    trackSet: TOWN,
    track: 'party_primary',
    rolled: never(PRIMARY_NEVER),
  },
  {
    id: 'ct.ct_court_probate_town.independent',
    trackSet: TOWN,
    track: 'independent',
    rolled: never(NOMINATING_NEVER),
  },
  writeIn(TOWN, 'ct.ct_court_probate_town.write_in'),
];
