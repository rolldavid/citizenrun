// The 2022 elections of the courts, as the Secretary of State's 2022 election calendar publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CIRCUIT_SECOND, SUPREME_DISTRICT_2, SUPREME_DISTRICT_3 } from './offices.ts';

const CIRCUIT_PETITIONS = 'March 29 Last day for Circuit Court Judges to file their petitions (SDCL 12-9-4, 12-6-4)';
const PRIMARY_DAY = 'June 7 PRIMARY ELECTION DAY';
const RETENTION_REQUEST =
  "August 2 Deadline for an incumbent justice of the Supreme Court to request the secretary of state to place the justice's name on the Supreme Court justice retention ballot. (ARSD 5:02:06:03:02) (first Tuesday in August)";
const GENERAL_DAY = 'November 8 GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State, 2022 Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2022%20Assets/2022ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
  },
  contests: [
    {
      id: 'sd-2022-circuit-court-contests',
      office: CIRCUIT_SECOND,
      year: 2022,
      expect: [
        { date: '2022-06-07', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${CIRCUIT_PETITIONS} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'sd-2022-supreme-district-2-retention',
      office: SUPREME_DISTRICT_2,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: `${RETENTION_REQUEST} … ${GENERAL_DAY}`,
    },
    {
      id: 'sd-2022-supreme-district-3-retention',
      office: SUPREME_DISTRICT_3,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: `${RETENTION_REQUEST} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'sd-2022-retention-request',
      office: SUPREME_DISTRICT_2,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: '2022-08-02', closesTime: null }],
      quote: `${RETENTION_REQUEST} … ${GENERAL_DAY}`,
    },
  ],
};
