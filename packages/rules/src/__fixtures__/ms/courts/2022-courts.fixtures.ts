// The 2022 judicial elections, as the Secretary of State's 2022 Candidate Qualifying Guide publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CIRCUIT_FIRST } from './offices.ts';

const GENERAL = 'General/Special Election Day ........................................................... Tuesday, November 8, 2022';
const RUNOFF = 'General/Special Runoff Election Day ............................................. Tuesday, November 29, 2022';
const JUDICIAL = 'Judicial Candidates';
const BEGINS = 'Qualifying Period Begins ............................................................. Monday, January 3, 2022';
const ENDS = 'Qualifying Period Ends ............................................ 5:00 p.m., Tuesday, February 1, 2022';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, 2022 Candidate Qualifying Guide',
    url: 'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2022%20Candidate%20Qualifying%20Guide_FINAL.pdf',
    retrievedOn: '2026-12-04',
    sha256: '15805eeb2d31e090f3899f3f46e7e67d37d1e42741bf8135860f2cecaf72407d',
  },
  contests: [
    {
      id: 'ms-2022-circuit-contests',
      office: CIRCUIT_FIRST,
      year: 2022,
      expect: [
        { date: '2022-11-08', kind: 'general', party: null },
        { date: '2022-11-29', kind: 'general_runoff', party: null },
      ],
      quote: `${GENERAL} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ms-2022-general-circuit',
      office: CIRCUIT_FIRST,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2022-01-03', closesOn: '2022-02-01', closesTime: '17:00' }],
      quote: `${JUDICIAL} … ${BEGINS} … ${ENDS} … ${GENERAL}`,
    },
  ],
};
