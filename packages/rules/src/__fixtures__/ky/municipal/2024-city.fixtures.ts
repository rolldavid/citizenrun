// The 2024 elections of the State Board of Elections' 2024 Kentucky election calendar: the primary
// of 2024-05-21 and the regular election of 2024-11-05; papers filed from 2023-11-08, by 4 p.m.
// on 2024-01-05 for a candidate who must run in a primary (and a nonpartisan city candidate),
// and by 4 p.m. on 2024-06-04 for an independent.
// The calendar's first entry names "an office on the ballot in 2023"; its date is the 2024 cycle's first filing day.
import type { RulesFixture } from '../../../types.ts';
import { cityContests, filingCases } from './offices.ts';

const DATES = {
  opens: '2023-11-08',
  primaryFiling: '2024-01-05',
  juneFiling: '2024-06-04',
  primary: '2024-05-21',
  general: '2024-11-05',
};
const OPENS = '11/8/23 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2023';
const ELECTIONS = '5/21 • Primary Election Day (first Tuesday after third Monday in May) ... 11/5 • General Election Day (first Tuesday after first Monday in November).';
const PRIMARY_FILING = `${OPENS} ... ` + '1/5 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const JUNE_FILING = `${OPENS} ... ` + '6/4 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2024 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'da6f02ed690b02a3893d53b677ad959856b71df828053ca34fbb708807c084b5',
  },
  contests: cityContests(2024, DATES, ELECTIONS),
  cases: filingCases(2024, DATES, { primaryFiling: PRIMARY_FILING, juneFiling: JUNE_FILING }, false),
};
