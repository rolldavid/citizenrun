// The court contests and filing windows of 2021's municipal primary and election, as the
// Department of State's calendar on its own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, DISTRICT_JUDGE_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const CONTESTS = 'MAY 18, 2021 MUNICIPAL PRIMARY … NOVEMBER 2, 2021 MUNICIPAL ELECTION … JANUARY 4, 2021 On or before this day, elected judges seeking retention election in 2021 must file their declarations of candidacy for retention election in the office of the SECRETARY OF THE COMMONWEALTH.';
const PAPERS = 'First day to circulate and file nomination papers March 10 … Last day to circulate and file nomination papers August 2 … Last day for withdrawal by candidates nominated by nomination papers August 9';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2021-05-18', kind: 'primary', party: 'democratic' },
  { date: '2021-05-18', kind: 'primary', party: 'republican' },
];
const ELECTION: ContestRef = { date: '2021-11-02', kind: 'general', party: null };
const RETENTION: ContestRef = { date: '2021-11-02', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2021 Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2021-Election-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a0807a818185d0b6ae602bb7f50c1053ed7502dbb154aaf72396324e053afe59',
  },
  contests: [
    {
      id: 'pa-2021-superior-court-contests',
      office: SUPERIOR_COURT,
      year: 2021,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2021-common-pleas-allegheny-contests',
      office: COMMON_PLEAS_ALLEGHENY,
      year: 2021,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2021-district-judge-contests',
      office: DISTRICT_JUDGE_ALLEGHENY,
      year: 2021,
      expect: [...PRIMARIES, ELECTION],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'pa-2021-superior-court-papers',
      office: SUPERIOR_COURT,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2021-03-10', petitionOpens: '2021-03-10', closesOn: '2021-08-02', petitionDue: '2021-08-02', withdrawalDeadline: '2021-08-09' },
      ],
      quote: PAPERS,
    },
    {
      id: 'pa-2021-common-pleas-allegheny-papers',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2021-03-10', petitionOpens: '2021-03-10', closesOn: '2021-08-02', petitionDue: '2021-08-02', withdrawalDeadline: '2021-08-09' },
      ],
      quote: PAPERS,
    },
  ],
};
