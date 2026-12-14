// The 2026 elections of the State Board of Elections' 2026 Kentucky election calendar: the primary
// of 2026-05-19 and the regular election of 2026-11-03; papers filed from 2025-11-05, by 4 p.m.
// on 2026-01-09 for a candidate who must run in a primary (and a nonpartisan city candidate),
// and by 4 p.m. on 2026-06-02 for an independent.
import type { RulesFixture } from '../../../types.ts';
import { cityContests, filingCases } from './offices.ts';

const DATES = {
  opens: '2025-11-05',
  primaryFiling: '2026-01-09',
  juneFiling: '2026-06-02',
  primary: '2026-05-19',
  general: '2026-11-03',
};
const OPENS = '11/5/25 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2026';
const ELECTIONS = '5/19 • Primary Election Day (first Tuesday after third Monday in May) ... 11/3 • General Election Day (first Tuesday after first Monday in November).';
const PRIMARY_FILING = `${OPENS} ... ` + '1/9 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const JUNE_FILING = `${OPENS} ... ` + '6/2 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2026 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '18838982bfbc4c4736dcdd28f74305a8b43c106405a4184f2a9cfae54a709b16',
  },
  contests: cityContests(2026, DATES, ELECTIONS),
  cases: filingCases(2026, DATES, { primaryFiling: PRIMARY_FILING, juneFiling: JUNE_FILING }, true),
};
