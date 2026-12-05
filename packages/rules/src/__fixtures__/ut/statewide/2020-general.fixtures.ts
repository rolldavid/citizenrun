import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, STATE_AUDITOR } from './offices.ts';

const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;
const UNAFFILIATED =
  'Unaffiliated Candidates You must submit verified signatures with your filing officer and declare candidacy between March 13, 2020 and 5:00 p.m. on March 19, 2020*. Late submission cannot be accepted.';
// 30 August 2020, the 65th day before the general election, was a Sunday.
const WRITE_IN =
  'The deadline to declare write-in candidacy is 5:00 p.m. on August 31, 2020*. Late submissions cannot be accepted.';

const OFFICES = [
  ['auditor', STATE_AUDITOR],
  ['house', REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2020 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2020/03/2020-Candidate-Manual-3-13-20.pdf',
    retrievedOn: '2026-12-04',
    sha256: '98587bf5d498089bd01cd0eb68422e3d8db9a949c15f553fd2078894006e24cd',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `ut-2020-general-${name}-unaffiliated`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2020-03-13', closesOn: '2020-03-19' }],
      quote: UNAFFILIATED,
    } as const,
    {
      id: `ut-2020-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2020-08-31', closesTime: '17:00' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
