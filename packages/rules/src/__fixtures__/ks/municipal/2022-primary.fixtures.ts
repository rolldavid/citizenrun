// The 2022 primary (2022-08-02) and general election (2022-11-08) on the Sedgwick County Election
// Office's 2022 election information: the township clerk's party declaration due by noon, June 1,
// and the independent nomination petition by noon, Monday, August 1.
import type { RulesFixture } from '../../../types.ts';
import { independentCases, partyCases, townshipContests } from './offices.ts';

const DATES = 'PRIMARY ELECTION | Tuesday, August 2 GENERAL ELECTION | Tuesday, November 8';
const PARTY = 'PRIMARY ELECTION | 12:00 p.m. Wednesday, June 1';
const INDEPENDENT = 'GENERAL ELECTION | 12:00 p.m. Monday, August 1';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Sedgwick County Election Office: 2022 Election Information',
    url: 'https://www.sedgwickcounty.org/media/61655/2022-election-information.pdf',
    retrievedOn: '2026-12-14',
    sha256: '0283fa3e153126713c992077000eda8452f303cce286f11db2160e09c2b4caeb',
  },
  contests: townshipContests(2022, ['clerk'], '2022-08-02', '2022-11-08', DATES),
  cases: [
    ...partyCases(
      'ks-2022-township-party',
      ['clerk'],
      '2022-08-02',
      [{ track: 'party_primary', closesOn: '2022-06-01', closesTime: '12:00' }],
      PARTY,
    ),
    ...independentCases(
      'ks-2022-township-independent',
      ['clerk'],
      '2022-11-08',
      [{ track: 'independent', closesOn: '2022-08-01', petitionDue: '2022-08-01', closesTime: '12:00' }],
      INDEPENDENT,
    ),
  ],
};
