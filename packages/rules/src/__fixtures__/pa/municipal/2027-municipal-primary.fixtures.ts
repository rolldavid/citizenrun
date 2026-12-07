// The Department of State's "2027 Pennsylvania Elections Important Dates to Remember": the
// municipal primary of May 18 and the municipal election of November 2, 2027, with the nomination
// petition and paper dates. August 1, 2027 is a Sunday: the papers' last day is Monday, August 2.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const DATES = {
  primary: '2027-05-18',
  election: '2027-11-02',
  petitionsOpen: '2027-02-16',
  petitionsClose: '2027-03-09',
  petitionWithdrawal: '2027-03-24',
  papersOpen: '2027-03-10',
  papersClose: '2027-08-02',
  papersWithdrawal: '2027-08-09',
} as const;

const PETITIONS =
  'First day to circulate and file nomination petitions …………………………............………..…February 16 Last day to circulate and file nomination petitions ...…………………………..............……….…. March 9';
const PAPERS_OPEN =
  'First day to circulate and file nomination papers …………………………………….............…..… March 10';
const PETITION_WITHDRAWAL =
  'Last day for withdrawal by candidates who filed nomination petitions without a court order ...............................................................................................…… March 24';
const PRIMARY =
  'MUNICIPAL PRIMARY …………………………….........………………………….............……...………… May 18';
const PAPERS_CLOSE =
  'Last day to circulate and file nomination papers ………………………………….............………... August 2';
const PAPERS_WITHDRAWAL =
  'Last day for withdrawal by candidates nominated by nomination papers without a court order ………............................................................................................. August 9';
const ELECTION =
  'MUNICIPAL ELECTION ………………………………………………….............……..............…… November 2';
const ELECTIONS = `${PRIMARY} ... ${ELECTION}`;

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: '2027 Pennsylvania Elections Important Dates to Remember',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2027/2027%20pennsylvania%20election%20important%20dates.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fdd49f83169c10eab62238edecd07353e2eeb443bfdca54f399dec2c1cca37e2',
  },
  contests: municipalContests(2027, DATES, ELECTIONS),
  cases: municipalCases(2027, DATES, {
    elections: ELECTIONS,
    petitions: PETITIONS,
    petitionWithdrawal: PETITION_WITHDRAWAL,
    papersOpen: PAPERS_OPEN,
    papersClose: PAPERS_CLOSE,
    papersWithdrawal: PAPERS_WITHDRAWAL,
  }),
};
