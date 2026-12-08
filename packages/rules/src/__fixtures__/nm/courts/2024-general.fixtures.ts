// The Santa Fe County Clerk's 2024 General Election Proclamation, which states the year's filing
// days (the Secretary of State's own 2024 proclamation is no longer published). 2024 is not a year
// in which the governor is elected, so no probate judge is elected in it; the magistrate division
// it names is left out (the family record says why).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_FIRST, METROPOLITAN_COURT } from './offices.ts';

const DAYS =
  'That the Primary Election is called to be held throughout the State of New Mexico and in Santa Fe County and precincts thereof on June 4, 2024, for the nomination of General Election candidates; and That the General Election is called to be held throughout the State of New Mexico in Santa Fe County and precincts thereof on November 5, 2024; and That the Primary Election shall be applicable to the following political parties: the Democratic Party, the Republican Party, and the Libertarian Party';
const PRIMARY_FILING =
  'Declarations of candidacy and nominating petitions for state representatives, state senators, district judges, metropolitan court judge, magistrate judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 12, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const WRITE_IN =
  'Declarations of intent to be a write-in candidate for state representatives, state senators, district judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 19, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const GENERAL_FILING =
  'Declarations of candidacy and nominating petitions for qualified minor party and unaffiliated candidates for state representatives, state senators, district judges, metropolitan court judges, magistrate judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const GENERAL_WRITE_IN =
  'Declarations of intent to be a write-in candidate for state representatives, state senators, district judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const RETENTION =
  'Declarations of candidacy for nonpartisan judicial retention for the Supreme Court, Court of Appeals, District Court, or Metropolitan Court shall be filed with the proper filing officer on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';

const ELECTIONS = [
  { date: '2024-06-04', kind: 'primary', party: 'democratic' },
  { date: '2024-06-04', kind: 'primary', party: 'libertarian' },
  { date: '2024-06-04', kind: 'primary', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
  { date: '2024-11-05', kind: 'retention', party: null },
] as const;

const MARCH_12 = {
  opensOn: '2024-03-12',
  closesOn: '2024-03-12',
  closesTime: '17:00',
  petitionDue: '2024-03-12',
} as const;
const JUNE_27 = { opensOn: '2024-06-27', closesOn: '2024-06-27', closesTime: '17:00' } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Santa Fe County Clerk, 2024 General Election Proclamation',
    url: 'https://www.santafecountynm.gov/uploads/documents/2024_Proclamation_English.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'd59f5749996b2bee0d4fcfbbf2aab10770a6f210563bd1f5e4c7dc13e314a89a',
  },
  contests: [
    {
      id: 'nm-2024-district-court-1-elections',
      office: DISTRICT_COURT_FIRST,
      year: 2024,
      expect: ELECTIONS,
      quote: `${DAYS} … ${RETENTION}`,
    },
    {
      id: 'nm-2024-metropolitan-court-elections',
      office: METROPOLITAN_COURT,
      year: 2024,
      expect: ELECTIONS,
      quote: `${DAYS} … ${RETENTION}`,
    },
  ],
  cases: [
    {
      id: 'nm-2024-district-court-1-primary',
      office: DISTRICT_COURT_FIRST,
      contest: { date: '2024-06-04', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', ...MARCH_12 },
        { track: 'write_in', opensOn: '2024-03-19', closesOn: '2024-03-19', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_FILING} … ${WRITE_IN}`,
    },
    {
      id: 'nm-2024-metropolitan-court-primary',
      office: METROPOLITAN_COURT,
      contest: { date: '2024-06-04', kind: 'primary', party: 'libertarian' },
      expect: [{ track: 'party_primary', ...MARCH_12 }],
      quote: PRIMARY_FILING,
    },
    {
      id: 'nm-2024-district-court-1-general',
      office: DISTRICT_COURT_FIRST,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'independent', ...JUNE_27, petitionDue: '2024-06-27' },
        { track: 'write_in', ...JUNE_27 },
      ],
      quote: `${GENERAL_FILING} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'nm-2024-metropolitan-court-general',
      office: METROPOLITAN_COURT,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', ...JUNE_27, petitionDue: '2024-06-27' }],
      quote: GENERAL_FILING,
    },
    {
      id: 'nm-2024-district-court-1-retention',
      office: DISTRICT_COURT_FIRST,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', ...JUNE_27 }],
      quote: RETENTION,
    },
  ],
};
