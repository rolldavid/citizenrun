// The county officers of the 2019 general state election, as the Secretary of State's 2019
// Candidate Qualifying Guide gives their election days (PIPE-rules-fixtures). The guide's qualifying
// deadline (5:00 p.m., Friday, March 1, 2019) is not a case: no holiday list reaches 2019, so no
// filing track of that year can be run.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { SHERIFF, SUPERVISORS } from './offices.ts';

const CALENDAR =
  '2019 ELECTIONS CALENDAR Primary Election Day ... Tuesday, August 6, 2019 Primary Runoff Election Day ... Tuesday, August 27, 2019 General Election Day ... Tuesday, November 5, 2019';

const ELECTED: readonly ContestRef[] = [
  { date: '2019-08-06', kind: 'primary', party: 'democratic' },
  { date: '2019-08-06', kind: 'primary', party: 'republican' },
  { date: '2019-08-27', kind: 'primary_runoff', party: 'democratic' },
  { date: '2019-08-27', kind: 'primary_runoff', party: 'republican' },
  { date: '2019-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, 2019 Candidate Qualifying Guide (revised October 2018)',
    url: 'https://www.sos.ms.gov/content/documents/Elections/2019%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd9a35376cee15fcd5febabd7c968e24ec0e879a27c5a794223c4bd9a9aafa753',
  },
  contests: [
    { id: 'ms-2019-sheriff', office: SHERIFF, year: 2019, expect: ELECTED, quote: CALENDAR },
    { id: 'ms-2019-supervisors', office: SUPERVISORS, year: 2019, expect: ELECTED, quote: CALENDAR },
  ],
  cases: [],
};
