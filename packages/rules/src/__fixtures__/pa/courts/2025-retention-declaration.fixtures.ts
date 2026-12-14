// The declaration of candidacy for retention of 2025's municipal election, as the Department of
// State's calendar on its own host publishes it (PIPE-rules-fixtures): the day the declaration is
// due with the Secretary of the Commonwealth and the last day to revoke it.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const DECLARATION = 'Monday, January 6, 2025 Deadline to File Judicial Declaration of Candidacy for Retention By this date, elected judges seeking retention in 2025 must file their declarations of candidacy for retention election in the office of the Secretary of the Commonwealth. … Tuesday, February 18, 2025 Deadline to Revoke Judicial Declaration for Retention – Precipitating Nominations for Vacancy by Primary Election Last day for a justice or a judge, who has filed a declaration of candidacy for retention under the provisions of Article V, Section 15 of the Constitution of the Commonwealth of Pennsylvania, to revoke the declaration by notifying the Secretary of the Commonwealth in writing.';

const RETENTION: ContestRef = { date: '2025-11-04', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2025 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf',
    retrievedOn: '2026-12-09',
    sha256: '96d4feb191cffc4fd363c312b967413ae671e329b9eb95f7852c17be532ae0bd',
  },
  contests: [],
  cases: [
    {
      id: 'pa-2025-retention-declaration-superior-court',
      office: SUPERIOR_COURT,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2025-01-06', closesTime: null, withdrawalDeadline: '2025-02-18' }],
      quote: DECLARATION,
    },
    {
      id: 'pa-2025-retention-declaration-common-pleas-allegheny',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2025-01-06', closesTime: null, withdrawalDeadline: '2025-02-18' }],
      quote: DECLARATION,
    },
  ],
};
