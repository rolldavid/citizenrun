// The 2026 elections of the judges of probate, as the Secretary of State's 2026 Candidate's Guide to
// Ballot Access states them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CUMBERLAND_PROBATE, SOMERSET_PROBATE } from './offices.ts';

const PROBATE = 'Maine Constitution, Art. VI, §6;4 MRS §301';
const PRIMARY_DAY =
  'Parties meeting the qualifications of 21-A MRS Chapter 5 are eligible to participate in the Primary Election on June 9, 2026. As of December 29, 2025, Maine has four (4) parties qualified for the 2026 election: Democratic, Green Independent, Libertarian, and Republican.';
const GENERAL_DAY = 'The General Election on November 3, 2026';
const FILING =
  'Petitions must be filed with the Secretary of State on or before 5 p.m. on March 16, 2026.';
const NON_PARTY =
  'Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2026.';
const PRIMARY_WRITE_IN =
  'By 5 p.m. on Tuesday, March 31, 2026 for the June 9, 2026 Primary Election';
const GENERAL_WRITE_IN =
  'By 5 p.m. on Tuesday, August 25, 2026 for the November 3, 2026 General Election.';
const SOMERSET =
  'Somerset County’s county officers (apart from District Attorney) are elected in non-partisan elections and appear only on the general election ballot.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2026 Candidate's Guide to Ballot Access",
    url: 'https://www1.maine.gov/sos/sites/maine.gov.sos/files/inline-files/2026%20Candidates%20Guide%20to%20Ballot%20Access%20Final.pdf',
    retrievedOn: '2026-12-04',
    sha256: '73daee9ecfb22c0356e3814f9adcbeaaefd8432e4b2e3585cd58d241836c1c23',
  },
  contests: [
    {
      id: 'me-2026-cumberland-contests',
      office: CUMBERLAND_PROBATE,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
        { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PROBATE} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'me-2026-primary-cumberland',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-16',
          closesTime: '17:00',
          petitionDue: '2026-03-16',
        },
      ],
      quote: `${PROBATE} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'me-2026-primary-cumberland-write-in',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' }],
      quote: PRIMARY_WRITE_IN,
    },
    {
      id: 'me-2026-general-cumberland',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-06-01',
        },
      ],
      quote: `${PROBATE} … ${NON_PARTY} … ${GENERAL_DAY}`,
    },
    {
      id: 'me-2026-general-cumberland-write-in',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' }],
      quote: GENERAL_WRITE_IN,
    },
    {
      id: 'me-2026-general-somerset',
      office: SOMERSET_PROBATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-06-01',
        },
      ],
      quote: `${SOMERSET} … ${NON_PARTY} … ${GENERAL_DAY}`,
    },
  ],
};
