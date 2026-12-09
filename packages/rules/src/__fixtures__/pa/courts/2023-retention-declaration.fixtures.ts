// The declaration of candidacy for retention of 2023's municipal election, as the Department of
// State's calendar on its own host publishes it (PIPE-rules-fixtures): the day the declaration is
// due with the Secretary of the Commonwealth and the last day to revoke it.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const DECLARATION = 'DECEMBER 30, 2022 On or before this day, elected judges seeking retention in 2023 must file their declarations of candidacy for retention election in the office of the SECRETARY OF THE COMMONWEALTH. … FEBRUARY 14 Last day for a justice or a judge, who has filed a declaration of candidacy for retention under the provisions of Article V, Section 15 of the Constitution of the Commonwealth of Pennsylvania, to revoke the declaration by notifying the SECRETARY OF THE COMMONWEALTH in writing.';

const RETENTION: ContestRef = { date: '2023-11-07', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2023 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf',
    retrievedOn: '2026-12-09',
    sha256: '985900febee420b56944418e6673d14ff51526b8fc3bff3624984d50bcf86947',
  },
  contests: [],
  cases: [
    {
      id: 'pa-2023-retention-declaration-superior-court',
      office: SUPERIOR_COURT,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2022-12-30', closesTime: null, withdrawalDeadline: '2023-02-14' }],
      quote: DECLARATION,
    },
    {
      id: 'pa-2023-retention-declaration-common-pleas-allegheny',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2022-12-30', closesTime: null, withdrawalDeadline: '2023-02-14' }],
      quote: DECLARATION,
    },
  ],
};
