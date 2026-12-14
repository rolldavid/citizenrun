// The 2026 retention filing of the judges, as the Secretary of State's official election calendar publishes it (PIPE-rules-fixtures).
// August 1, 2026 is a Saturday: the calendar gives Monday, August 3.
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUDGE } from './offices.ts';

const ELECTIONS = 'Primary Election: May 12, 2026 General Election: November 3, 2026';
const RETENTION = 'Filing deadline for judicial officeholders to place their name on the general election ballot for retention. §24-814';
const DEADLINE = `3-Aug ${RETENTION}`;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State, 2026 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: [
    {
      id: 'ne-2026-supreme-court-retention-contests',
      office: SUPREME_COURT_JUDGE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: `${ELECTIONS} … ${RETENTION}`,
    },
    {
      id: 'ne-2026-district-court-retention-contests',
      office: DISTRICT_COURT_JUDGE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: `${ELECTIONS} … ${RETENTION}`,
    },
  ],
  cases: [
    {
      id: 'ne-2026-supreme-court-retention-request',
      office: SUPREME_COURT_JUDGE,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2026-08-03' }],
      quote: `${ELECTIONS} … ${DEADLINE}`,
    },
    {
      id: 'ne-2026-district-court-retention-request',
      office: DISTRICT_COURT_JUDGE,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2026-08-03' }],
      quote: `${ELECTIONS} … ${DEADLINE}`,
    },
  ],
};
