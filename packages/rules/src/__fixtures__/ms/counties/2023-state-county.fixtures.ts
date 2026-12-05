// The county officers and the election commissioners of supervisors Districts Two and Four at the
// 2023 general state election, as the Secretary of State's 2023 Candidate Qualifying Guide gives
// their election days and qualifying deadlines (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMISSIONER_DISTRICT_2, SHERIFF, SUPERVISORS } from './offices.ts';

const CALENDAR =
  '2023 ELECTIONS CALENDAR Primary Election Day ... Tuesday, August 8, 2023 Primary Runoff Election Day ... Tuesday, August 29, 2023 General/Special Election Day ... Tuesday, November 7, 2023 General/Special Runoff Election Day ... Tuesday, November 28, 2023';
const COUNTY_OFFICES =
  'County Offices Sheriff, Chancery Clerk, Circuit Clerk, Tax Assessor, Tax Collector, Coroner, County Attorney, Surveyor, Qualifying Period Begins ... Tuesday, January 3, 2023 Qualifying Deadline ... 5:00 p.m., Wednesday, February 1, 2023';
const DISTRICT_OFFICES =
  'County District Offices Supervisors, Justice Court Judge, Constables, Election Commissioners Districts Two (2) and Four (4) Qualifying Period Begins ... Tuesday, January 3, 2023 Qualifying Deadline ... 5:00 p.m., Wednesday, February 1, 2023';

const ELECTED: readonly ContestRef[] = [
  { date: '2023-08-08', kind: 'primary', party: 'democratic' },
  { date: '2023-08-08', kind: 'primary', party: 'republican' },
  { date: '2023-08-29', kind: 'primary_runoff', party: 'democratic' },
  { date: '2023-08-29', kind: 'primary_runoff', party: 'republican' },
  { date: '2023-11-07', kind: 'general', party: null },
];
const PRIMARY: ContestRef = { date: '2023-08-08', kind: 'primary', party: 'democratic' };
const GENERAL: ContestRef = { date: '2023-11-07', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, 2023 Candidate Qualifying Guide (revised October 2022)',
    url: 'https://www.sos.ms.gov/content/documents/elections/2023/2023%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: '26c35239e8d3ff7d2b459a1f60c5cdf0ea464307b892303369b858bf67c48758',
  },
  contests: [
    { id: 'ms-2023-sheriff', office: SHERIFF, year: 2023, expect: ELECTED, quote: CALENDAR },
    { id: 'ms-2023-supervisors', office: SUPERVISORS, year: 2023, expect: ELECTED, quote: CALENDAR },
    {
      id: 'ms-2023-election-commissioner-district-2',
      office: COMMISSIONER_DISTRICT_2,
      year: 2023,
      expect: [
        { date: '2023-11-07', kind: 'general', party: null },
        { date: '2023-11-28', kind: 'general_runoff', party: null },
      ],
      quote: CALENDAR,
    },
  ],
  cases: [
    {
      id: 'ms-2023-primary-sheriff',
      office: SHERIFF,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2023-02-01', closesTime: '17:00' }],
      quote: COUNTY_OFFICES,
    },
    {
      id: 'ms-2023-primary-supervisor',
      office: SUPERVISORS,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2023-02-01', closesTime: '17:00' }],
      quote: DISTRICT_OFFICES,
    },
    {
      id: 'ms-2023-general-sheriff',
      office: SHERIFF,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2023-02-01', closesTime: '17:00' }],
      quote: COUNTY_OFFICES,
    },
    {
      id: 'ms-2023-general-supervisor',
      office: SUPERVISORS,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2023-02-01', closesTime: '17:00' }],
      quote: DISTRICT_OFFICES,
    },
    {
      id: 'ms-2023-general-election-commissioner-district-2',
      office: COMMISSIONER_DISTRICT_2,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2023-02-01',
          closesTime: '17:00',
          petitionDue: '2023-02-01',
        },
      ],
      quote: DISTRICT_OFFICES,
    },
  ],
};
