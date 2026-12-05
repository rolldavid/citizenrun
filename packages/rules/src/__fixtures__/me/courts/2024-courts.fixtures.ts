// The 2024 elections of the judges of probate, as the Secretary of State's 2024 Candidate's Guide to
// Ballot Access states them, from the Legislature's library copy (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SOMERSET_PROBATE, YORK_PROBATE } from './offices.ts';

const PROBATE = 'Judge of Probate';
const PRIMARY_DAY =
  'Parties meeting the qualifications of 21-A MRS Chapter 5 are eligible to participate in the Primary Election on June 11, 2024. As of 12/29/23, Maine has three (3) parties that are currently qualified for the 2024 election: Democratic, Green Independent, and Republican.';
const GENERAL_DAY = 'November 5, 2024 General Election';
const FILING =
  'Petitions must be filed with the Secretary of State on or before 5 p.m. on March 15, 2024.';
const NON_PARTY =
  'Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 3, 2024.';
const PRIMARY_WRITE_IN =
  'By 5 p.m. on Tuesday, April 2, 2024 for the June 11 , 2024 Primary Election';
const GENERAL_WRITE_IN =
  'By 5 p.m. on Tuesday, August 27, 2024 for the November 5, 2024 General Election.';
const SOMERSET =
  'Under the provisions of this charter, county officers (with the exception of District Attorney) are elected in a non-partisan election and appear only on the General Election ballot.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2024 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2024.pdf',
    retrievedOn: '2026-12-04',
    sha256: '99f2f9772d460396903d7728265e4e53e5d69bb43109b17b002515caae108df1',
  },
  contests: [
    {
      id: 'me-2024-york-contests',
      office: YORK_PROBATE,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: 'democratic' },
        { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
        { date: '2024-06-11', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PROBATE} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'me-2024-somerset-contests',
      office: SOMERSET_PROBATE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: `${SOMERSET} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'me-2024-primary-york',
      office: YORK_PROBATE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-03-15',
          closesTime: '17:00',
          petitionDue: '2024-03-15',
        },
      ],
      quote: `${PROBATE} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'me-2024-primary-york-write-in',
      office: YORK_PROBATE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
      expect: [{ track: 'write_in', closesOn: '2024-04-02', closesTime: '17:00' }],
      quote: PRIMARY_WRITE_IN,
    },
    {
      id: 'me-2024-general-york',
      office: YORK_PROBATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionDue: '2024-06-03',
        },
      ],
      quote: `${PROBATE} … ${NON_PARTY} … ${GENERAL_DAY}`,
    },
    {
      id: 'me-2024-general-york-write-in',
      office: YORK_PROBATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-08-27', closesTime: '17:00' }],
      quote: GENERAL_WRITE_IN,
    },
    {
      id: 'me-2024-general-somerset',
      office: SOMERSET_PROBATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionDue: '2024-06-03',
        },
      ],
      quote: `${SOMERSET} … ${NON_PARTY} … ${GENERAL_DAY}`,
    },
    {
      id: 'me-2024-general-somerset-write-in',
      office: SOMERSET_PROBATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-08-27', closesTime: '17:00' }],
      quote: `${SOMERSET} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
