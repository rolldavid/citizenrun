// The county officers of the 2019 general state election, as the Secretary of State's 2019
// Candidate Qualifying Guide gives their election days and qualifying deadline (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { SHERIFF, SUPERVISORS } from './offices.ts';

const CALENDAR =
  '2019 ELECTIONS CALENDAR Primary Election Day ... Tuesday, August 6, 2019 Primary Runoff Election Day ... Tuesday, August 27, 2019 General Election Day ... Tuesday, November 5, 2019';
const QUALIFYING =
  'County and County District Office Qualifying Period Begins ... Wednesday, January 2, 2019 Qualifying Period Ends ... 5:00 p.m., Friday, March 1, 2019';

const ELECTED: readonly ContestRef[] = [
  { date: '2019-08-06', kind: 'primary', party: 'democratic' },
  { date: '2019-08-06', kind: 'primary', party: 'republican' },
  { date: '2019-08-27', kind: 'primary_runoff', party: 'democratic' },
  { date: '2019-08-27', kind: 'primary_runoff', party: 'republican' },
  { date: '2019-11-05', kind: 'general', party: null },
];
const PRIMARY: ContestRef = { date: '2019-08-06', kind: 'primary', party: 'republican' };
const GENERAL: ContestRef = { date: '2019-11-05', kind: 'general', party: null };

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
  cases: [
    {
      id: 'ms-2019-primary-sheriff',
      office: SHERIFF,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2019-03-01', closesTime: '17:00' }],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2019-primary-supervisor',
      office: SUPERVISORS,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2019-03-01', closesTime: '17:00' }],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2019-general-sheriff',
      office: SHERIFF,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2019-03-01', closesTime: '17:00' }],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2019-general-supervisor',
      office: SUPERVISORS,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2019-03-01', closesTime: '17:00' }],
      quote: QUALIFYING,
    },
  ],
};
