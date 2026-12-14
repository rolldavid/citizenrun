// The 2026 retention request deadline of the courts, as the Secretary of State's 2026 election calendar publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { INCUMBENT_JUSTICE } from './offices.ts';

const RETENTION_REQUEST =
  'August 4 An incumbent justice of the Supreme Court must request that the Secretary of State place their name on the ballot for a retention election by the first Tuesday in August';
const GENERAL_DAY = 'November 3 GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State, 2026 Election Calendar',
    url: 'https://sdsos.gov/elections-voting/upcoming-elections/general-information/2026%20Election%20Assets/Election%20Information/2026ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'f557a8fea578d3a1857f3e69e7edf3a963d6644c83a1d004a7e863255d31c876',
  },
  contests: [],
  cases: [
    {
      id: 'sd-2026-retention-request',
      office: INCUMBENT_JUSTICE,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2026-08-04', closesTime: null }],
      quote: `${RETENTION_REQUEST} … ${GENERAL_DAY}`,
    },
  ],
};
