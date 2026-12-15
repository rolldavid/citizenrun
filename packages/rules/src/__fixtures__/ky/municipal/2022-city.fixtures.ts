// The 2022 elections of the State Board of Elections' 2022 Kentucky election calendar: the primary
// of 2022-05-17 and the regular election of 2022-11-08; papers filed from 2021-11-03, by 4 p.m.
// on 2022-01-25 for a candidate who must run in a primary (and a nonpartisan city candidate),
// and by 4 p.m. on 2022-06-07 for an independent.
// The calendar moves the deadline of candidates who must run in a primary to January 25 for 2022 only (HB 172).
import type { RulesFixture } from '../../../types.ts';
import { cityContests, filingCases } from './offices.ts';

const DATES = {
  opens: '2021-11-03',
  primaryFiling: '2022-01-25',
  juneFiling: '2022-06-07',
  primary: '2022-05-17',
  general: '2022-11-08',
};
const OPENS = '11/3/21 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2022';
const ELECTIONS = '5/17 ... Primary Election Day (first Tuesday after third Monday in May) ... 11/8 ... General Election Day (first Tuesday after first Monday in November).';
const PRIMARY_FILING = `${OPENS} ... ` + '1/25 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (changed by HB 172).';
const JUNE_FILING = `${OPENS} ... ` + '6/7 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2022 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '52b459802d72bc0bc84791bbac730d526ad4b350ae94e0b9cd7076539cc971f9',
  },
  contests: cityContests(2022, DATES, ELECTIONS),
  cases: filingCases(2022, DATES, { primaryFiling: PRIMARY_FILING, juneFiling: JUNE_FILING }, true),
};
