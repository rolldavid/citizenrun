// The 2022 retention filing of the judges, as the Secretary of State's official election calendar publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUDGE } from './offices.ts';

const ELECTIONS = 'Primary Election: May 10, 2022 General Election: November 8, 2022';
const RETENTION = 'Filing deadline for judicial office holders to place their name on the general election ballot for retention. §24-814';
const DEADLINE = `1-Aug ${RETENTION}`;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State, 2022 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2022/2022_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
  },
  contests: [
    {
      id: 'ne-2022-supreme-court-retention-contests',
      office: SUPREME_COURT_JUDGE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: `${ELECTIONS} … ${RETENTION}`,
    },
    {
      id: 'ne-2022-district-court-retention-contests',
      office: DISTRICT_COURT_JUDGE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: `${ELECTIONS} … ${RETENTION}`,
    },
  ],
  cases: [
    {
      id: 'ne-2022-supreme-court-retention-request',
      office: SUPREME_COURT_JUDGE,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2022-08-01' }],
      quote: `${ELECTIONS} … ${DEADLINE}`,
    },
    {
      id: 'ne-2022-district-court-retention-request',
      office: DISTRICT_COURT_JUDGE,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2022-08-01' }],
      quote: `${ELECTIONS} … ${DEADLINE}`,
    },
  ],
};
