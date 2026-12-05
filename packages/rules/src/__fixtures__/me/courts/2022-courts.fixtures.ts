// The 2022 elections of the judges of probate, as the Secretary of State's 2022 Candidate's Guide to
// Ballot Access states them, from the Legislature's library copy (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CUMBERLAND_PROBATE, SOMERSET_PROBATE } from './offices.ts';

const PROBATE = '4 MRS §301';
const PRIMARY_DAY =
  'Parties meeting the qualifications of 21-A MRS Chapter 5 are eligible to participate in the Primary Election on June 14, 2022. Parties currently qualified to participate in the 2022 Primary Election are Democratic Party, Green Independent Party, Libertarian Party and Republican Party.';
const GENERAL_DAY =
  'the November 8, 2022 general election for Governor, State Senate and State Representative';
const FILING =
  'Petitions must be filed with the Secretary of State on or before 5 p.m. on March 15, 2022.';
const NON_PARTY =
  'Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2022.';
const WRITE_IN =
  'no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election and September 9, 2022 for the General Election.';
const SOMERSET =
  'Under the provisions of this charter, county officers (except for District Attorney) are elected in a non-partisan election and appear only on the General Election ballot.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2022 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2022.pdf',
    retrievedOn: '2026-12-04',
    sha256: '90d4de518b1cbd384069638a32facc33fba4ef8fe520fd7f2ede0bf3f7c9a5c1',
  },
  contests: [
    {
      id: 'me-2022-cumberland-contests',
      office: CUMBERLAND_PROBATE,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'green_independent' },
        { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PROBATE} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'me-2022-primary-cumberland',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-03-15',
          closesTime: '17:00',
          petitionDue: '2022-03-15',
        },
      ],
      quote: `${PROBATE} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'me-2022-primary-cumberland-write-in',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2022-06-14', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2022-04-15', closesTime: '17:00' }],
      quote: `${PRIMARY_DAY} … ${WRITE_IN}`,
    },
    {
      id: 'me-2022-general-cumberland',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionDue: '2022-06-01',
        },
      ],
      quote: `${PROBATE} … ${NON_PARTY} … ${GENERAL_DAY}`,
    },
    {
      id: 'me-2022-general-cumberland-write-in',
      office: CUMBERLAND_PROBATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-09-09', closesTime: '17:00' }],
      quote: `${GENERAL_DAY} … ${WRITE_IN}`,
    },
    {
      id: 'me-2022-general-somerset',
      office: SOMERSET_PROBATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionDue: '2022-06-01',
        },
      ],
      quote: `${SOMERSET} … ${NON_PARTY} … ${GENERAL_DAY}`,
    },
  ],
};
