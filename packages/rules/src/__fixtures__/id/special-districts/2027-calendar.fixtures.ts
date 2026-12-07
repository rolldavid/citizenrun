// The May 18 and November 2, 2027 elections: the Secretary of State's 2027 calendar (revised
// 12/03/2026), which sends petitions to the county clerk under chapter 235 of 2026.
import type { RulesFixture } from '../../../types.ts';
import {
  CEMETERY_COMMISSIONER,
  FIRE_COMMISSIONER,
  LIBRARY_TRUSTEE,
  WATER_SEWER_DIRECTOR,
} from './offices.ts';

const MAY_FILING =
  'MAR. 1—12 Nonpartisan Candidate Filing Period: Petitions must be filed by 5 p.m. — with the county clerk— to nominate political subdivision candidates — for the May 18 election. [§34-1404, Idaho Code]';
const MAY_WRITE_IN =
  'MAR. 19 Nonpartisan Write-In Candidates: Deadline for write-in candidates to file a declaration of intent with the county clerk for the May 18 election. [§34-1407, Idaho Code]';
const MAY_WITHDRAWAL =
  'MAR. 19 Candidate Withdrawal Deadline: Last day nonpartisan candidates can withdraw from the May 18 election. [§34-1405A, Idaho Code]';
const MAY_ELECTION_DAY =
  'MAY 18 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';
const NOVEMBER_FILING =
  'AUG. 16 – 27 City and Nonpartisan Candidate Filing Window: Candidates may file nomination petitions with the county clerk beginning at 8 a.m. on Monday and must be filed by 5:00 p.m. on the last day of the filing period. [§34-1404 and §50-410, Idaho Code]';
const NOVEMBER_WRITE_IN =
  'SEP. 3 City and Political Subdivision Nonpartisan Write-In Candidates: Deadline for write-in candidates for office to file a declaration of intent with the county clerk for the Nov. 2 election. [§34-1407, Idaho Code]';
const NOVEMBER_WITHDRAWAL =
  'SEP. 3 Nonpartisan Candidate Withdrawal Deadline: Last day nonpartisan candidates can withdraw from the Nov. 2 election. [§34-1405A, Idaho Code]';
const NOVEMBER_ELECTION_DAY =
  'NOV. 2 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';

const MAY_2027 = { date: '2027-05-18', kind: 'general', party: null } as const;
const NOVEMBER_2027 = { date: '2027-11-02', kind: 'general', party: null } as const;

const MAY_TRACKS = [
  {
    track: 'nonpartisan',
    opensOn: '2027-03-01',
    closesOn: '2027-03-12',
    closesTime: '17:00',
    withdrawalDeadline: '2027-03-19',
  },
  { track: 'write_in', closesOn: '2027-03-19' },
] as const;
const NOVEMBER_TRACKS = [
  {
    track: 'nonpartisan',
    opensOn: '2027-08-16',
    closesOn: '2027-08-27',
    closesTime: '17:00',
    withdrawalDeadline: '2027-09-03',
  },
  { track: 'write_in', closesOn: '2027-09-03' },
] as const;
const MAY_QUOTE = `${MAY_FILING} … ${MAY_WRITE_IN} … ${MAY_WITHDRAWAL}`;
const NOVEMBER_QUOTE = `${NOVEMBER_FILING} … ${NOVEMBER_WRITE_IN} … ${NOVEMBER_WITHDRAWAL}`;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Secretary of State: 2027 Election Calendar (revised 12/03/2026)',
    url: 'https://archive.voteidaho.gov/download/2027-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '47c2abe19386604d0436ed01d45296e35e9f52957f05bbbf48245cca72298a72',
  },
  contests: [
    {
      id: 'id-2027-contests-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      year: 2027,
      expect: [MAY_2027],
      quote: MAY_ELECTION_DAY,
    },
    {
      id: 'id-2027-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2027,
      expect: [NOVEMBER_2027],
      quote: NOVEMBER_ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'id-2027-may-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      contest: MAY_2027,
      expect: MAY_TRACKS,
      quote: MAY_QUOTE,
    },
    {
      id: 'id-2027-may-libraryTrustee',
      office: LIBRARY_TRUSTEE,
      contest: MAY_2027,
      expect: MAY_TRACKS,
      quote: MAY_QUOTE,
    },
    {
      id: 'id-2027-november-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: NOVEMBER_2027,
      expect: NOVEMBER_TRACKS,
      quote: NOVEMBER_QUOTE,
    },
    {
      id: 'id-2027-november-cemeteryCommissioner',
      office: CEMETERY_COMMISSIONER,
      contest: NOVEMBER_2027,
      expect: NOVEMBER_TRACKS,
      quote: NOVEMBER_QUOTE,
    },
  ],
};
