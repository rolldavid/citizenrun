// The 2024 retention filing of the judges, as the Secretary of State's official election calendar publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUDGE } from './offices.ts';

const ELECTIONS = 'Primary Election: May 14, 2024 General Election: November 5, 2024';
const RETENTION = 'Filing deadline for judicial officeholders to place their name on the general election ballot for retention. §24-814';
const DEADLINE = `1-Aug ${RETENTION}`;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State, 2024 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: [
    {
      id: 'ne-2024-supreme-court-retention-contests',
      office: SUPREME_COURT_JUDGE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: `${ELECTIONS} … ${RETENTION}`,
    },
    {
      id: 'ne-2024-district-court-retention-contests',
      office: DISTRICT_COURT_JUDGE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: `${ELECTIONS} … ${RETENTION}`,
    },
  ],
  cases: [
    {
      id: 'ne-2024-supreme-court-retention-request',
      office: SUPREME_COURT_JUDGE,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2024-08-01' }],
      quote: `${ELECTIONS} … ${DEADLINE}`,
    },
    {
      id: 'ne-2024-district-court-retention-request',
      office: DISTRICT_COURT_JUDGE,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2024-08-01' }],
      quote: `${ELECTIONS} … ${DEADLINE}`,
    },
  ],
};
