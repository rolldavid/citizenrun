// The declaration of candidacy for retention of 2021's municipal election, as the Department of
// State's calendar on its own host publishes it (PIPE-rules-fixtures): the day the declaration is
// due with the Secretary of the Commonwealth and the last day to revoke it.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const DECLARATION = 'JANUARY 4, 2021 On or before this day, elected judges seeking retention election in 2021 must file their declarations of candidacy for retention election in the office of the SECRETARY OF THE COMMONWEALTH. … FEBRUARY 16 Last day for a justice or a judge, who has filed a declaration of candidacy for retention under the provisions of Article V, Sec- tion 15 of the Constitution of the Commonwealth of Pennsylvania, to revoke the declaration by notifying the SECRETARY OF THE COMMON- WEALTH in writing.';

const RETENTION: ContestRef = { date: '2021-11-02', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2021 Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2021-Election-Calendar.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'a0807a818185d0b6ae602bb7f50c1053ed7502dbb154aaf72396324e053afe59',
  },
  contests: [],
  cases: [
    {
      id: 'pa-2021-retention-declaration-superior-court',
      office: SUPERIOR_COURT,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2021-01-04', closesTime: null, withdrawalDeadline: '2021-02-16' }],
      quote: DECLARATION,
    },
    {
      id: 'pa-2021-retention-declaration-common-pleas-allegheny',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2021-01-04', closesTime: null, withdrawalDeadline: '2021-02-16' }],
      quote: DECLARATION,
    },
  ],
};
