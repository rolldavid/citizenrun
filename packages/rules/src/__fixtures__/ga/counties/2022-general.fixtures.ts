// Fulton County's 2022 qualifying information: the chairman of the Board of Commissioners on the
// May 24, 2022 general primary, its June 21 runoff, the November 8 election and its December 6
// runoff; party candidates qualifying from 9:00 a.m. March 7 to noon March 11, 2022; independent
// candidates for county office filing in the same week and their nomination petitions from June 27
// to noon July 12; and the write-in notice by September 6.
import type { RulesFixture } from '../../../types.ts';
import { FULTON_2022, electedYear } from './calendars.ts';
import { FULTON_COMMISSION_CHAIRMAN } from './offices.ts';

const OFFICE = 'Fulton County Office Qualifying Fee State Court Judge $5,088.33 Chief Magistrate Judge $3,282.78 Fulton County Commission Chair $1,110.00';
const DATES =
  'The General Primary will be held on May 24, 2022, and the General Election will be held on November 8, 2022.';
const RUNOFFS =
  '6/21/2022 Tuesday General Primary Runoff, Nonpartisan General Runoff Election, and Special Runoff Election Date 11/8/2022 Tuesday General Election 12/6/2022 Tuesday General Election Runoff Date for Local and State Offices';

export const fixture: RulesFixture = {
  state: 'GA',
  source: FULTON_2022,
  contests: [
    {
      id: 'ga-2022-fulton-commission-chairman-contests',
      office: FULTON_COMMISSION_CHAIRMAN,
      year: 2022,
      expect: electedYear('2022-05-24', '2022-06-21', '2022-11-08', '2022-12-06'),
      quote: `${OFFICE} ${DATES} ${RUNOFFS}`,
    },
  ],
  cases: [
    {
      id: 'ga-2022-primary-fulton-commission-chairman',
      office: FULTON_COMMISSION_CHAIRMAN,
      contest: { date: '2022-05-24', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-07',
          closesOn: '2022-03-11',
          closesTime: '12:00',
        },
      ],
      quote:
        'Qualifying Period: March 7, 2022 (beginning at 9:00 a.m.) through 12:00 noon March 11, 2022, for a Political Party Candidate to file a Notice of Candidacy to have their name placed on the General Primary Ballot O.C.G.A. §21-2-153 (c)(1)',
    },
    {
      id: 'ga-2022-general-fulton-commission-chairman-independent',
      office: FULTON_COMMISSION_CHAIRMAN,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2022-03-07',
          closesOn: '2022-03-11',
          closesTime: '12:00',
          petitionOpens: '2022-06-27',
          petitionDue: '2022-07-12',
        },
      ],
      quote:
        'For Independent /Political Body Candidates November General Election – November 8, 2022 COUNTY OFFICES ONLY The First Qualifying Period 9:00 AM - March 7, 2022 ending 12:00 Noon - March 11, 2022 The Second Qualifying Period 9:00 a.m. - June 27, 2022 ending 12:00 Noon – July 12, 2022',
    },
    {
      id: 'ga-2022-general-fulton-commission-chairman-write-in',
      office: FULTON_COMMISSION_CHAIRMAN,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-09-06' }],
      quote:
        '9/6/2022 Tuesday LAST day to file & publish Notice of Intention of Write-In Candidacy (State ICounty) for the November General Election',
    },
  ],
};
