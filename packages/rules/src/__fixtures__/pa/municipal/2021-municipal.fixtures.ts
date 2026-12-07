// The Department of State's 2021 Election Calendar: the municipal primary of May 18 and the
// municipal election of November 2, 2021, with its "Important Dates to Remember" for nomination
// petitions and papers. August 1, 2021 was a Sunday: the papers' last day is Monday, August 2.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const DATES = {
  primary: '2021-05-18',
  election: '2021-11-02',
  petitionsOpen: '2021-02-16',
  petitionsClose: '2021-03-09',
  petitionWithdrawal: '2021-03-24',
  papersOpen: '2021-03-10',
  papersClose: '2021-08-02',
  papersWithdrawal: '2021-08-09',
} as const;

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Commonwealth of Pennsylvania, Department of State: 2021 Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2021-Election-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a0807a818185d0b6ae602bb7f50c1053ed7502dbb154aaf72396324e053afe59',
  },
  contests: municipalContests(
    2021,
    DATES,
    'MAY 18, 2021 MUNICIPAL PRIMARY NOVEMBER 2, 2021 MUNICIPAL ELECTION',
  ),
  cases: municipalCases(2021, DATES, {
    elections: 'MAY 18, 2021 MUNICIPAL PRIMARY NOVEMBER 2, 2021 MUNICIPAL ELECTION',
    petitions:
      'First day to circulate and file nomination petitions February 16 Last day to circulate and file nomination petitions March 9',
    petitionWithdrawal:
      'Last day for withdrawal by candidates who filed nomination petitions March 24',
    papersOpen: 'First day to circulate and file nomination papers March 10',
    papersClose: 'Last day to circulate and file nomination papers August 2',
    papersWithdrawal:
      'Last day for withdrawal by candidates nominated by nomination papers August 9',
  }),
};
