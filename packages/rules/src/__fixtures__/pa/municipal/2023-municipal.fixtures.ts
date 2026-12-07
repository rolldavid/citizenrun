// The Department of State's 2023 Municipal Election Calendar: the municipal primary of May 16 and
// the municipal election of November 7, 2023, with its dated entries for nomination petitions and
// papers.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const DATES = {
  primary: '2023-05-16',
  election: '2023-11-07',
  petitionsOpen: '2023-02-14',
  petitionsClose: '2023-03-07',
  petitionWithdrawal: '2023-03-22',
  papersOpen: '2023-03-08',
  papersClose: '2023-08-01',
  papersWithdrawal: '2023-08-08',
} as const;

const ELECTIONS = 'MAY 16, 2023 MUNICIPAL PRIMARY NOVEMBER 7, 2023 MUNICIPAL ELECTION';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Commonwealth of Pennsylvania, Department of State: 2023 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '985900febee420b56944418e6673d14ff51526b8fc3bff3624984d50bcf86947',
  },
  contests: municipalContests(2023, DATES, ELECTIONS),
  cases: municipalCases(2023, DATES, {
    elections: ELECTIONS,
    petitions:
      'FEBRUARY 14 First legal day to circulate and FILE nomination petitions. ... MARCH 7 Last day to circulate and FILE nomination petitions.',
    petitionWithdrawal:
      'MARCH 22 Last day for candidates who have filed nomination petitions for the primary election to withdraw, by 5:00 P.M.',
    papersOpen:
      'MARCH 8 First legal day to circulate and FILE nomination papers nominating independent candidates of political bodies or candidates of minor political parties.',
    papersClose:
      'AUGUST 1 Last day to circulate and FILE nomination papers nominating minor political party candidates or political body candidates (including independent candidates).',
    papersWithdrawal:
      'AUGUST 8 Last day for candidates of political bodies, who have filed nomination papers, to withdraw.',
  }),
};
