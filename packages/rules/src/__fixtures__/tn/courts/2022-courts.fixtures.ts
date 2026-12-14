// The 2022 county general election, as the Shelby County Election Commission publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  COURT_OF_APPEALS_JUDGE,
  COURT_OF_CRIMINAL_APPEALS_JUDGE,
  SHELBY_CIRCUIT_JUDGE,
  SHELBY_SESSIONS_CRIMINAL_JUDGE,
  SUPREME_COURT_JUSTICE,
} from './offices.ts';

const ELECTION =
  'County General Election and State/Federal Primary Election—Thursday, August 4, 2022 Offices on the ballot: Circuit Court Judge, Division I';
const SESSIONS = 'General Sessions Criminal Court Judge, Division 7';
const PETITIONS = 'First Day to Pick up Petitions Monday, February 7, 2022';
const QUALIFYING =
  'Qualifying Deadline Thursday, April 7, 2022 12:00 Noon** for all except State Senate';
const WITHDRAWAL = 'Withdrawal Deadline Thursday, April 14, 2022';
const RETENTION_PAGE = 'Thursday, August 4, 2022 Offices on the Ballot, Continued';
const ELECTION_DAY = 'Election Day Thursday, August 4, 2022';
const SUPREME_RETENTION = 'Judicial Retention Questions, Supreme Court';
const APPEALS_RETENTION =
  'Judicial Retention Question, Court of Appeals, Eastern Division Judicial Retention Question, Court of Appeals, Middle Division Judicial Retention Question, Court of Appeals, Western Division';
const CRIMINAL_APPEALS_RETENTION =
  'Judicial Retention Question, Court of Criminal Appeals, Eastern Division Judicial Retention Question, Court of Criminal Appeals, Middle Division Judicial Retention Question, Court of Criminal Appeals, Western Division';
const NOT_ON_MAY =
  '**Please note that this deadline applies only to those offices that were not on the May 3, 2022 primary ballot.';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission, Key Dates and Offices to be Elected, August 4, 2022',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Key-Dates-and-Offices-to-be-Elected-August-2022-Election-with-Arlington-and-Revised-Senate-Date_0.pdf',
    retrievedOn: '2026-12-04',
    sha256: '220a062bcb81ee46fc38bb804790dfa393db6564c39e8164a2c2ad3566ff5263',
  },
  contests: [
    {
      id: 'tn-2022-shelby-circuit-contests',
      office: SHELBY_CIRCUIT_JUDGE,
      year: 2022,
      expect: [{ date: '2022-08-04', kind: 'general', party: null }],
      quote: ELECTION,
    },
    {
      id: 'tn-2022-shelby-sessions-contests',
      office: SHELBY_SESSIONS_CRIMINAL_JUDGE,
      year: 2022,
      expect: [{ date: '2022-08-04', kind: 'general', party: null }],
      quote: `${ELECTION} … ${SESSIONS}`,
    },
    {
      id: 'tn-2022-supreme-court-retention',
      office: SUPREME_COURT_JUSTICE,
      year: 2022,
      expect: [{ date: '2022-08-04', kind: 'retention', party: null }],
      quote: `${RETENTION_PAGE} … ${SUPREME_RETENTION} … ${ELECTION_DAY}`,
    },
    {
      id: 'tn-2022-court-of-appeals-retention',
      office: COURT_OF_APPEALS_JUDGE,
      year: 2022,
      expect: [{ date: '2022-08-04', kind: 'retention', party: null }],
      quote: `${RETENTION_PAGE} … ${APPEALS_RETENTION} … ${ELECTION_DAY}`,
    },
    {
      id: 'tn-2022-court-of-criminal-appeals-retention',
      office: COURT_OF_CRIMINAL_APPEALS_JUDGE,
      year: 2022,
      expect: [{ date: '2022-08-04', kind: 'retention', party: null }],
      quote: `${RETENTION_PAGE} … ${CRIMINAL_APPEALS_RETENTION} … ${ELECTION_DAY}`,
    },
  ],
  cases: [
    {
      id: 'tn-2022-general-shelby-circuit',
      office: SHELBY_CIRCUIT_JUDGE,
      contest: { date: '2022-08-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-04-07',
          closesTime: '12:00',
          petitionOpens: '2022-02-07',
          withdrawalDeadline: '2022-04-14',
        },
      ],
      quote: `${PETITIONS} … ${QUALIFYING} … ${WITHDRAWAL} … ${NOT_ON_MAY}`,
    },
  ],
};
