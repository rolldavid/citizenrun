// The 2024 primary from the Santa Fe County Clerk's 2024 general election proclamation: the election
// days and parties, the filing days of NMSA 1978, § 1-8-26(A) and (B) and the write-in filing day
// of § 1-8-36.1(C).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR, US_REPRESENTATIVE, US_SENATOR } from './offices.ts';

const PRIMARY = { date: '2024-06-04', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
/** The Democratic, Republican and Libertarian parties the proclamation names, and the general election. */
const PARTISAN: readonly ContestRef[] = [
  { ...PRIMARY, party: 'democratic' },
  { ...PRIMARY, party: 'libertarian' },
  { ...PRIMARY, party: 'republican' },
  GENERAL,
];
const DAYS =
  'That the Primary Election is called to be held throughout the State of New Mexico and in Santa Fe County and precincts thereof on June 4, 2024, for the nomination of General Election candidates; and';
const PREPRIMARY =
  'Declarations of candidacy by pre-primary convention designation and nominating petitions for the office of President of the United States, United States Senator, and three United States Representatives, shall be filed with the Secretary of State on Tuesday, February 6, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const OTHER =
  'Declarations of candidacy and nominating petitions for state representatives, state senators, district judges, metropolitan court judge, magistrate judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 12, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const FEDERAL_WRITE_IN =
  'Declarations of intent to be a write-in candidate for the offices of United States representative, and statewide offices shall be filed with the Secretary of State on Tuesday, March 19, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const LEGISLATIVE_WRITE_IN =
  'Declarations of intent to be a write-in candidate for state representatives, state senators, district judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 19, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';

function filingDay(date: string) {
  return [
    { track: 'party_primary', opensOn: date, closesOn: date, closesTime: '17:00', petitionDue: date },
  ] as const;
}

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Santa Fe County Clerk 2024 General Election Proclamation',
    url: 'https://www.santafecountynm.gov/uploads/documents/2024_Proclamation_English.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'd59f5749996b2bee0d4fcfbbf2aab10770a6f210563bd1f5e4c7dc13e314a89a',
  },
  contests: [
    {
      id: 'nm-2024-house-contests',
      office: REPRESENTATIVE,
      year: 2024,
      expect: PARTISAN,
      quote: DAYS,
    },
    { id: 'nm-2024-senate-contests', office: SENATOR, year: 2024, expect: PARTISAN, quote: DAYS },
    {
      id: 'nm-2024-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2024,
      expect: PARTISAN,
      quote: DAYS,
    },
  ],
  cases: [
    {
      id: 'nm-2024-primary-us-senate-filing-day',
      office: US_SENATOR,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: filingDay('2024-02-06'),
      quote: PREPRIMARY,
    },
    {
      id: 'nm-2024-primary-us-house-filing-day',
      office: US_REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: filingDay('2024-02-06'),
      quote: PREPRIMARY,
    },
    {
      id: 'nm-2024-primary-house-filing-day',
      office: REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: filingDay('2024-03-12'),
      quote: OTHER,
    },
    {
      id: 'nm-2024-primary-senate-filing-day',
      office: SENATOR,
      contest: { ...PRIMARY, party: 'libertarian' },
      expect: filingDay('2024-03-12'),
      quote: OTHER,
    },
    {
      id: 'nm-2024-primary-us-house-write-in',
      office: US_REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2024-03-19', closesTime: '17:00' }],
      quote: FEDERAL_WRITE_IN,
    },
    {
      id: 'nm-2024-primary-house-write-in',
      office: REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2024-03-19', closesTime: '17:00' }],
      quote: LEGISLATIVE_WRITE_IN,
    },
    {
      id: 'nm-2024-primary-senate-write-in',
      office: SENATOR,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2024-03-19', closesTime: '17:00' }],
      quote: LEGISLATIVE_WRITE_IN,
    },
  ],
};
