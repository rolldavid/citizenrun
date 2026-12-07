// The 2024 general election's unaffiliated and write-in filing day, the twenty-third day after the
// 4 June primary (NMSA 1978, §§ 1-8-52(A), 1-8-66(A)), from the Santa Fe County Clerk's 2024
// general election proclamation.
import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR, US_REPRESENTATIVE, US_SENATOR } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const FEDERAL_UNAFFILIATED =
  'Declarations of candidacy and nominating petitions for unaffiliated candidates for the office of President of the United States, United States Senator, and three United States Representatives, shall be filed with the Secretary of State on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const LEGISLATIVE_UNAFFILIATED =
  'Declarations of candidacy and nominating petitions for qualified minor party and unaffiliated candidates for state representatives, state senators, district judges, metropolitan court judges, magistrate judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const FEDERAL_WRITE_IN =
  'Declarations of intent to be a write-in candidate for the offices of United States representative, and statewide offices, shall be filed with the Secretary of State on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';
const LEGISLATIVE_WRITE_IN =
  'Declarations of intent to be a write-in candidate for state representatives, state senators, district judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.';

const INDEPENDENT = [
  {
    track: 'independent',
    opensOn: '2024-06-27',
    closesOn: '2024-06-27',
    closesTime: '17:00',
    petitionDue: '2024-06-27',
  },
] as const;
const WRITE_IN = [{ track: 'write_in', closesOn: '2024-06-27', closesTime: '17:00' }] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Santa Fe County Clerk 2024 General Election Proclamation',
    url: 'https://www.santafecountynm.gov/uploads/documents/2024_Proclamation_English.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'd59f5749996b2bee0d4fcfbbf2aab10770a6f210563bd1f5e4c7dc13e314a89a',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2024-general-us-senate-independent',
      office: US_SENATOR,
      contest: GENERAL,
      expect: INDEPENDENT,
      quote: FEDERAL_UNAFFILIATED,
    },
    {
      id: 'nm-2024-general-house-independent',
      office: REPRESENTATIVE,
      contest: GENERAL,
      expect: INDEPENDENT,
      quote: LEGISLATIVE_UNAFFILIATED,
    },
    {
      id: 'nm-2024-general-senate-independent',
      office: SENATOR,
      contest: GENERAL,
      expect: INDEPENDENT,
      quote: LEGISLATIVE_UNAFFILIATED,
    },
    {
      id: 'nm-2024-general-us-house-write-in',
      office: US_REPRESENTATIVE,
      contest: GENERAL,
      expect: WRITE_IN,
      quote: FEDERAL_WRITE_IN,
    },
    {
      id: 'nm-2024-general-house-write-in',
      office: REPRESENTATIVE,
      contest: GENERAL,
      expect: WRITE_IN,
      quote: LEGISLATIVE_WRITE_IN,
    },
    {
      id: 'nm-2024-general-senate-write-in',
      office: SENATOR,
      contest: GENERAL,
      expect: WRITE_IN,
      quote: LEGISLATIVE_WRITE_IN,
    },
  ],
};
