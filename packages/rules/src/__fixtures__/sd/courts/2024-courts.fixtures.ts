// The 2024 elections of the courts, as the Secretary of State's 2024 election calendar publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SUPREME_DISTRICT_5 } from './offices.ts';

const RETENTION_REQUEST =
  "August 6 Deadline for an incumbent justice of the Supreme Court to request the secretary of state to place the justice's name on the Supreme Court justice retention ballot. (ARSD 5:02:06:03:02) (SDCL 16-1-2.2) (first Tuesday in August)";
const GENERAL_DAY = 'November 5 GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State, 2024 Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
  },
  contests: [
    {
      id: 'sd-2024-supreme-district-5-retention',
      office: SUPREME_DISTRICT_5,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: `${RETENTION_REQUEST} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'sd-2024-retention-request',
      office: SUPREME_DISTRICT_5,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2024-08-06', closesTime: null }],
      quote: `${RETENTION_REQUEST} … ${GENERAL_DAY}`,
    },
  ],
};
