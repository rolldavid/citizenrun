// The Secretary of State's 2026 General Election Proclamation (filed January 26, 2026): the year's
// primary and general election days, the parties holding primaries and the filing days.
import type { RulesFixture } from '../../../types.ts';
import {
  COURT_OF_APPEALS,
  DISTRICT_COURT_FIRST,
  MAGISTRATE_SANTA_FE,
  METROPOLITAN_COURT,
  MUNICIPAL_LOS_ALAMOS,
  PROBATE_SANTA_FE,
} from './offices.ts';

const DAYS =
  'That the Primary Election is called to be held throughout the State of New Mexico and in each county and precincts thereof on June 2, 2026, for the nomination of General Election candidates; and That the General Election is called to be held throughout the State of New Mexico in each county and precincts thereof on November 3, 2026; and That the Primary Election shall be applicable to the Democratic Party and the Republican Party';
const STATEWIDE_FILING =
  'Declarations of candidacy by pre-primary convention designation and nominating petitions for the office of United States Representative, Governor, Lieutenant Governor, Secretary of State, Attorney General, State Auditor, State Treasurer, Commissioner of Public Lands, and one judge of the Court of Appeals, shall be filed with the Secretary of State on Tuesday, February 3, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const OTHER_FILING =
  'Declarations of candidacy and nominating petitions for state representatives, one state senator, district judges, metropolitan court judges, magistrate judges, and public education commissioners, shall be filed with the county clerk of the county in which the candidate resides, on Tuesday, March 10, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const COUNTY_FILING =
  'Declarations of candidacy and filing fees or, in lieu thereof, pauper statements for all other elective county offices, shall be filed with the county clerk of the county in which the candidate resides, on Tuesday, March 10, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const STATEWIDE_WRITE_IN =
  'Declarations of intent to be a write-in candidate for the offices of United States Senator, United States Representative, and all statewide offices, shall be filed with the Secretary of State on Tuesday, March 17, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const DISTRICT_WRITE_IN =
  'Declarations of intent to be a write-in candidate for state representatives, one state senator, district judges, one district attorney, and public education commissioners shall be filed with the county clerk of the county in which the candidate resides, on Tuesday, March 17, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const STATEWIDE_GENERAL =
  'Declarations of candidacy by pre-primary convention designation and nominating petitions for the office of United States Representative, Governor, Lieutenant Governor, Secretary of State, Attorney General, State Auditor, State Treasurer, Commissioner of Public Lands, and one judge of the Court of Appeals, shall be filed with the Secretary of State on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const OTHER_GENERAL =
  'Declarations of candidacy and nominating petitions for state representatives, one state senator, district judges, one district attorney, metropolitan court judges, magistrate judges, and … education commissioners, shall be filed with the county clerk of the county in which the candidate resides, on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const COUNTY_GENERAL =
  'Declarations of candidacy and filing fees or, in lieu thereof, pauper statements for all other elective county offices shall be filed with the county clerk of the county in which the candidate resides on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const STATEWIDE_GENERAL_WRITE_IN =
  'Declarations of intent to be a write-in candidate for the office of United States Senator, United States Representative, and all statewide offices, shall be filed with the Secretary of State on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const DISTRICT_GENERAL_WRITE_IN =
  'Declarations of intent to be a write-in candidate for state representatives, one state senator, district judges, and public education commissioners shall be filed with the county clerk of the county in which the candidate resides, on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.';
const METRO_RETENTION =
  'Declarations of candidacy for nonpartisan judicial retention for the Metropolitan Court shall be filed with the county clerk on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00';

const PRIMARIES = [
  { date: '2026-06-02', kind: 'primary', party: 'democratic' },
  { date: '2026-06-02', kind: 'primary', party: 'republican' },
] as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const RETENTION = { date: '2026-11-03', kind: 'retention', party: null } as const;
const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'republican' } as const;

const MARCH_10 = {
  opensOn: '2026-03-10',
  closesOn: '2026-03-10',
  closesTime: '17:00',
} as const;
const MARCH_17 = { opensOn: '2026-03-17', closesOn: '2026-03-17', closesTime: '17:00' } as const;
const JUNE_25 = { opensOn: '2026-06-25', closesOn: '2026-06-25', closesTime: '17:00' } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State, 2026 General Election Proclamation',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-General-Election-Proclamation-English.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a0efc2d279ebb3414ab92afee77e8e583c2cc3302026fbfc8ed5ea65ae492cc4',
  },
  contests: [
    {
      id: 'nm-2026-court-of-appeals-elections',
      office: COURT_OF_APPEALS,
      year: 2026,
      expect: [...PRIMARIES, GENERAL, RETENTION],
      quote: `${DAYS} … ${METRO_RETENTION}`,
    },
    {
      id: 'nm-2026-magistrate-santa-fe-elections',
      office: MAGISTRATE_SANTA_FE,
      year: 2026,
      expect: [...PRIMARIES, GENERAL],
      quote: `${DAYS} … SANTA FE COUNTY … FOUR MAGISTRATE JUDGES`,
    },
    {
      id: 'nm-2026-probate-santa-fe-elections',
      office: PROBATE_SANTA_FE,
      year: 2026,
      expect: [...PRIMARIES, GENERAL],
      quote: `${DAYS} … SANTA FE COUNTY … ONE PROBATE JUDGE`,
    },
    {
      id: 'nm-2026-municipal-los-alamos-elections',
      office: MUNICIPAL_LOS_ALAMOS,
      year: 2026,
      expect: [...PRIMARIES, GENERAL],
      quote: `${DAYS} … LOS ALAMOS COUNTY ONE MAGISTRATE JUDGE ONE MUNICIPAL JUDGE`,
    },
  ],
  cases: [
    {
      id: 'nm-2026-court-of-appeals-primary',
      office: COURT_OF_APPEALS,
      contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-03',
          closesOn: '2026-02-03',
          closesTime: '17:00',
          petitionDue: '2026-02-03',
        },
        { track: 'write_in', ...MARCH_17 },
      ],
      quote: `${STATEWIDE_FILING} … ${STATEWIDE_WRITE_IN}`,
    },
    {
      id: 'nm-2026-district-court-1-primary',
      office: DISTRICT_COURT_FIRST,
      contest: PRIMARY,
      expect: [
        { track: 'party_primary', ...MARCH_10, petitionDue: '2026-03-10' },
        { track: 'write_in', ...MARCH_17 },
      ],
      quote: `${OTHER_FILING} … ${DISTRICT_WRITE_IN}`,
    },
    {
      id: 'nm-2026-magistrate-santa-fe-primary',
      office: MAGISTRATE_SANTA_FE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', ...MARCH_10, petitionDue: '2026-03-10' }],
      quote: OTHER_FILING,
    },
    {
      id: 'nm-2026-probate-santa-fe-primary',
      office: PROBATE_SANTA_FE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', ...MARCH_10 }],
      quote: COUNTY_FILING,
    },
    {
      id: 'nm-2026-court-of-appeals-general',
      office: COURT_OF_APPEALS,
      contest: GENERAL,
      expect: [
        { track: 'independent', ...JUNE_25, petitionDue: '2026-06-25' },
        { track: 'write_in', ...JUNE_25 },
      ],
      quote: `${STATEWIDE_GENERAL} … ${STATEWIDE_GENERAL_WRITE_IN}`,
    },
    {
      id: 'nm-2026-district-court-1-general',
      office: DISTRICT_COURT_FIRST,
      contest: GENERAL,
      expect: [
        { track: 'independent', ...JUNE_25, petitionDue: '2026-06-25' },
        { track: 'write_in', ...JUNE_25 },
      ],
      quote: `${OTHER_GENERAL} … ${DISTRICT_GENERAL_WRITE_IN}`,
    },
    {
      id: 'nm-2026-magistrate-santa-fe-general',
      office: MAGISTRATE_SANTA_FE,
      contest: GENERAL,
      expect: [{ track: 'independent', ...JUNE_25, petitionDue: '2026-06-25' }],
      quote: OTHER_GENERAL,
    },
    {
      id: 'nm-2026-probate-santa-fe-general',
      office: PROBATE_SANTA_FE,
      contest: GENERAL,
      expect: [{ track: 'independent', ...JUNE_25 }],
      quote: COUNTY_GENERAL,
    },
    {
      id: 'nm-2026-municipal-los-alamos-primary',
      office: MUNICIPAL_LOS_ALAMOS,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', ...MARCH_10 }],
      quote: COUNTY_FILING,
    },
    {
      id: 'nm-2026-municipal-los-alamos-general',
      office: MUNICIPAL_LOS_ALAMOS,
      contest: GENERAL,
      expect: [{ track: 'independent', ...JUNE_25 }],
      quote: COUNTY_GENERAL,
    },
    {
      id: 'nm-2026-metropolitan-court-retention',
      office: METROPOLITAN_COURT,
      contest: RETENTION,
      expect: [{ track: 'incumbent', ...JUNE_25 }],
      quote: METRO_RETENTION,
    },
  ],
};
