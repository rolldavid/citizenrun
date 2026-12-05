// The 2026 judicial elections, as the Secretary of State's 2026 Candidate Qualifying Guide publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CIRCUIT_FIRST, SUPREME_SECOND } from './offices.ts';

const GENERAL = 'General/Special Election Day ........................................................... Tuesday, November 3, 2026';
const RUNOFF = 'General/Special Runoff Election Day ................................................Tuesday, December 1, 2026';
const JUDICIAL = 'Judicial Candidates';
const BEGINS = 'Qualifying Period Begins ……………………………………....... Friday, January 2, 2026';
const ENDS = 'Qualifying Period Ends …………………………… 5:00 p.m. Monday, February 2, 2026';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, Candidate Qualifying Guide, revised 12/2/2025',
    url: 'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2026%20Candidate%20Qualifying%20Guide%20revised%20and%20final%20for%20pubs.pdf',
    retrievedOn: '2026-12-04',
    sha256: '280b2f098e97c27e916bb9b44fadec2a9e8b02f387b7698cab94b86774bbac89',
  },
  contests: [
    {
      id: 'ms-2026-circuit-contests',
      office: CIRCUIT_FIRST,
      year: 2026,
      expect: [
        { date: '2026-11-03', kind: 'general', party: null },
        { date: '2026-12-01', kind: 'general_runoff', party: null },
      ],
      quote: `${GENERAL} … ${RUNOFF}`,
    },
    {
      id: 'ms-2026-supreme-contests',
      office: SUPREME_SECOND,
      year: 2026,
      expect: [
        { date: '2026-11-03', kind: 'general', party: null },
        { date: '2026-12-01', kind: 'general_runoff', party: null },
      ],
      quote: `${GENERAL} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ms-2026-general-circuit',
      office: CIRCUIT_FIRST,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-01-02', closesOn: '2026-02-02', closesTime: '17:00' }],
      quote: `${JUDICIAL} … ${BEGINS} … ${ENDS} … ${GENERAL}`,
    },
    {
      id: 'ms-2026-general-supreme',
      office: SUPREME_SECOND,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-01-02', closesOn: '2026-02-02', closesTime: '17:00' }],
      quote: `${JUDICIAL} … ${BEGINS} … ${ENDS} … ${GENERAL}`,
    },
  ],
};
