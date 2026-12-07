// The court contests and filing windows of 2023's municipal primary and election, as the
// Department of State's calendar on its own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, DISTRICT_JUDGE_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const CONTESTS = 'MAY 16, 2023 MUNICIPAL PRIMARY … NOVEMBER 7, 2023 MUNICIPAL ELECTION … DECEMBER 30, 2022 On or before this day, elected judges seeking retention in 2023 must file their declarations of candidacy for retention election in the office of the SECRETARY OF THE COMMONWEALTH.';
const PETITIONS = 'First day to circulate and file nomination petitions......................................... February 14 … Last day to circulate and file nomination petitions............................................... March 7 … Last day for withdrawal by candidates who filed nomination petitions ...............March 22';
const PAPERS = 'First day to circulate and file nomination papers ................................................. March 8 … Last day to circulate and file nomination papers ................................................ August 1 … Last day for withdrawal by candidates nominated by nomination papers .......... August 8';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2023-05-16', kind: 'primary', party: 'democratic' },
  { date: '2023-05-16', kind: 'primary', party: 'republican' },
];
const ELECTION: ContestRef = { date: '2023-11-07', kind: 'general', party: null };
const RETENTION: ContestRef = { date: '2023-11-07', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2023 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '985900febee420b56944418e6673d14ff51526b8fc3bff3624984d50bcf86947',
  },
  contests: [
    {
      id: 'pa-2023-superior-court-contests',
      office: SUPERIOR_COURT,
      year: 2023,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2023-common-pleas-allegheny-contests',
      office: COMMON_PLEAS_ALLEGHENY,
      year: 2023,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2023-district-judge-contests',
      office: DISTRICT_JUDGE_ALLEGHENY,
      year: 2023,
      expect: [...PRIMARIES, ELECTION],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'pa-2023-superior-court-petitions',
      office: SUPERIOR_COURT,
      contest: { date: '2023-05-16', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2023-02-14', petitionOpens: '2023-02-14', closesOn: '2023-03-07', petitionDue: '2023-03-07', withdrawalDeadline: '2023-03-22' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2023-superior-court-papers',
      office: SUPERIOR_COURT,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2023-03-08', petitionOpens: '2023-03-08', closesOn: '2023-08-01', petitionDue: '2023-08-01', withdrawalDeadline: '2023-08-08' },
      ],
      quote: PAPERS,
    },
    {
      id: 'pa-2023-common-pleas-allegheny-petitions',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: { date: '2023-05-16', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2023-02-14', petitionOpens: '2023-02-14', closesOn: '2023-03-07', petitionDue: '2023-03-07', withdrawalDeadline: '2023-03-22' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2023-common-pleas-allegheny-papers',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2023-03-08', petitionOpens: '2023-03-08', closesOn: '2023-08-01', petitionDue: '2023-08-01', withdrawalDeadline: '2023-08-08' },
      ],
      quote: PAPERS,
    },
  ],
};
