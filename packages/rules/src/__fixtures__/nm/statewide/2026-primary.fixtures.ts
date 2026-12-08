// The 2026 primary from the Secretary of State's 2026 general election proclamation (filed 26
// January 2026): the election days and parties, the filing days of NMSA 1978, § 1-8-26(A) and (B)
// and the write-in filing day of § 1-8-36.1(C).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LAND_COMMISSIONER,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  STATE_AUDITOR,
  STATE_TREASURER,
  US_REPRESENTATIVE,
} from './offices.ts';

const PRIMARY = { date: '2026-06-02', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
/** The Democratic and Republican parties the proclamation names, and the general election. */
const PARTISAN: readonly ContestRef[] = [
  { ...PRIMARY, party: 'democratic' },
  { ...PRIMARY, party: 'republican' },
  GENERAL,
];
const DAYS =
  'That the Primary Election is called to be held throughout the State of New Mexico and in each county and precincts thereof on June 2, 2026, for the nomination of General Election candidates;';
const PREPRIMARY =
  'Declarations of candidacy by pre-primary convention designation and nominating petitions for the office of United States Representative, Governor, Lieutenant Governor, Secretary of State, Attorney General, State Auditor, State Treasurer, Commissioner of Public Lands, and one judge of the Court of Appeals, shall be filed with the Secretary of State on Tuesday, February 3, 2026, between the hours of 9:00 a.m. and 5 :00 p.m.';
const OTHER =
  'Declarations of candidacy and nominating petitions for state representatives , one state senator, district judges, metropolitan court judges , magistrate judges , and public education commissioners, shall be filed with the county clerk of the county in which the candidate resides , on Tuesday, March 10, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const STATEWIDE_WRITE_IN =
  'Declarations of intent to be a write-in candidate for the offices of United States Senator, United States Representative , and all statewide offices, shall be filed with the Secretary of State on Tuesday, March 17, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';

const EXECUTIVES = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['auditor', STATE_AUDITOR],
  ['treasurer', STATE_TREASURER],
  ['land-commissioner', LAND_COMMISSIONER],
] as const;

function filingDay(date: string) {
  return [
    { track: 'party_primary', opensOn: date, closesOn: date, closesTime: '17:00', petitionDue: date },
  ] as const;
}

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State 2026 General Election Proclamation',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-General-Election-Proclamation-English.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a0efc2d279ebb3414ab92afee77e8e583c2cc3302026fbfc8ed5ea65ae492cc4',
  },
  contests: [
    ...EXECUTIVES.map(([name, office]) => ({
      id: `nm-2026-${name}-contests`,
      office,
      year: 2026,
      expect: PARTISAN,
      quote: DAYS,
    })),
    {
      id: 'nm-2026-house-contests',
      office: REPRESENTATIVE,
      year: 2026,
      expect: PARTISAN,
      quote: DAYS,
    },
  ],
  cases: [
    ...EXECUTIVES.flatMap(([name, office]) => [
      {
        id: `nm-2026-primary-${name}-filing-day`,
        office,
        contest: { ...PRIMARY, party: 'democratic' },
        expect: filingDay('2026-02-03'),
        quote: PREPRIMARY,
      } as const,
      {
        id: `nm-2026-primary-${name}-write-in`,
        office,
        contest: { ...PRIMARY, party: 'republican' },
        expect: [{ track: 'write_in', closesOn: '2026-03-17', closesTime: '17:00' }],
        quote: STATEWIDE_WRITE_IN,
      } as const,
    ]),
    {
      id: 'nm-2026-primary-us-house-filing-day',
      office: US_REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: filingDay('2026-02-03'),
      quote: PREPRIMARY,
    },
    {
      id: 'nm-2026-primary-house-filing-day',
      office: REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: filingDay('2026-03-10'),
      quote: OTHER,
    },
  ],
};
