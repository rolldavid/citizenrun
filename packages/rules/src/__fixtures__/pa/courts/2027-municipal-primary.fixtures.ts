// The court contests and filing windows of 2027's municipal primary and election, as the
// Department of State's calendar on its own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, DISTRICT_JUDGE_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const CONTESTS = 'MUNICIPAL PRIMARY …………………………….........………………………….............……...………… May 18 … MUNICIPAL ELECTION ………………………………………………….............……..............…… November 2';
const PETITIONS = 'First day to circulate and file nomination petitions …………………………............………..…February 16 … Last day to circulate and file nomination petitions ...…………………………..............……….…. March 9 … Last day for withdrawal by candidates who filed nomination petitions without a court order ...............................................................................................…… March 24';
const PAPERS = 'First day to circulate and file nomination papers …………………………………….............…..… March 10 … Last day to circulate and file nomination papers ………………………………….............………... August 2 … Last day for withdrawal by candidates nominated by nomination papers without a court order ………............................................................................................. August 9';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2027-05-18', kind: 'primary', party: 'democratic' },
  { date: '2027-05-18', kind: 'primary', party: 'republican' },
];
const ELECTION: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
const RETENTION: ContestRef = { date: '2027-11-02', kind: 'retention', party: null };

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2027 Pennsylvania Elections Important Dates to Remember',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2027/2027%20pennsylvania%20election%20important%20dates.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fdd49f83169c10eab62238edecd07353e2eeb443bfdca54f399dec2c1cca37e2',
  },
  contests: [
    {
      id: 'pa-2027-superior-court-contests',
      office: SUPERIOR_COURT,
      year: 2027,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2027-common-pleas-allegheny-contests',
      office: COMMON_PLEAS_ALLEGHENY,
      year: 2027,
      expect: [...PRIMARIES, ELECTION, RETENTION],
      quote: CONTESTS,
    },
    {
      id: 'pa-2027-district-judge-contests',
      office: DISTRICT_JUDGE_ALLEGHENY,
      year: 2027,
      expect: [...PRIMARIES, ELECTION],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'pa-2027-superior-court-petitions',
      office: SUPERIOR_COURT,
      contest: { date: '2027-05-18', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2027-02-16', petitionOpens: '2027-02-16', closesOn: '2027-03-09', petitionDue: '2027-03-09', withdrawalDeadline: '2027-03-24' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2027-superior-court-papers',
      office: SUPERIOR_COURT,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2027-03-10', petitionOpens: '2027-03-10', closesOn: '2027-08-02', petitionDue: '2027-08-02', withdrawalDeadline: '2027-08-09' },
      ],
      quote: PAPERS,
    },
    {
      id: 'pa-2027-common-pleas-allegheny-petitions',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: { date: '2027-05-18', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2027-02-16', petitionOpens: '2027-02-16', closesOn: '2027-03-09', petitionDue: '2027-03-09', withdrawalDeadline: '2027-03-24' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2027-common-pleas-allegheny-papers',
      office: COMMON_PLEAS_ALLEGHENY,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2027-03-10', petitionOpens: '2027-03-10', closesOn: '2027-08-02', petitionDue: '2027-08-02', withdrawalDeadline: '2027-08-09' },
      ],
      quote: PAPERS,
    },
    {
      id: 'pa-2027-district-judge-petitions',
      office: DISTRICT_JUDGE_ALLEGHENY,
      contest: { date: '2027-05-18', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2027-02-16', petitionOpens: '2027-02-16', closesOn: '2027-03-09', petitionDue: '2027-03-09', closesTime: null, withdrawalDeadline: '2027-03-24' },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2027-district-judge-papers',
      office: DISTRICT_JUDGE_ALLEGHENY,
      contest: ELECTION,
      expect: [
        { track: 'independent', opensOn: '2027-03-10', petitionOpens: '2027-03-10', closesOn: '2027-08-02', petitionDue: '2027-08-02', closesTime: null, withdrawalDeadline: '2027-08-09' },
      ],
      quote: PAPERS,
    },
  ],
};
