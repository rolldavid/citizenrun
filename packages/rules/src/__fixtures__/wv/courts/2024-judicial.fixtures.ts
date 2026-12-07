// The 2024 nonpartisan judicial election held with the primary: the Secretary of State's 2024
// elections calendar (a Wayback Machine copy of its own page, D-955), with the candidate filing
// period, the last day to withdraw and the write-in deadline (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  APPEALS_JUDGE,
  EIGHTH_CIRCUIT_JUDGE,
  ELEVENTH_FAMILY_JUDGE,
  KANAWHA_MAGISTRATE,
  SUPREME_JUSTICE,
} from './offices.ts';

const ELECTIONS = 'PRIMARY ELECTION – May 14, 2024 GENERAL ELECTION – November 5, 2024';
const FILING =
  'January 8 - January 27, 2024 Candidate Filing Period Not earlier than second Monday in January and not later than last Saturday in January preceding primary election, candidates for nomination or election in the Primary Election file certificates of announcement of candidacy and filing fee with: … Hours for in-person filing on the final day, January 27, 2024: • Secretary of State: 9:00 a.m. until 11:59 p.m. • County Clerk’s office: 9:00 a.m. until 12:00 p.m. Mailed Certificate of Announcement Deadline: Must be postmarked by the U.S. Postal Service before midnight E.S.T. on January 27, 2024. … February 13, 2024 Last Day for Candidate to Withdraw from Primary Election';
const WRITE_IN =
  'March 26, 2024 Write-In Candidate Filing Deadline for Election of ONLY Nonpartisan offices: 1. Judicial races … Eligible persons who seek to be elected by write-in votes to an office which is to be filled at the Primary Election shall file a write-in candidate’s certificate of announcement by the 49th day before the Primary Election.';
const ELECTION_DAY = { date: '2024-05-14', kind: 'general', party: null } as const;
const CERTIFICATE = {
  track: 'nonpartisan',
  opensOn: '2024-01-08',
  closesOn: '2024-01-27',
  closesTime: '23:59',
  withdrawalDeadline: '2024-02-13',
} as const;
const WRITE_IN_EXPECT = { track: 'write_in', closesOn: '2024-03-26' } as const;

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, 2024 Elections Calendar (web.archive.org capture 20240123212107)',
    url: 'https://sos.wv.gov/elections/Documents/West%20Virginia%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'efa995643ee8c22ee52ec5a5e7cdeaef48bcfdd9238ad4311b69f6874a2e47bb',
  },
  contests: [
    {
      id: 'wv-2024-supreme-contests',
      office: SUPREME_JUSTICE,
      year: 2024,
      expect: [ELECTION_DAY],
      quote: `${ELECTIONS} Races on the ballot in 2024: … • Justice of Supreme Court of Appeals`,
    },
    {
      id: 'wv-2024-appeals-contests',
      office: APPEALS_JUDGE,
      year: 2024,
      expect: [ELECTION_DAY],
      quote: `${ELECTIONS} Races on the ballot in 2024: … • Judge of the Intermediate Court of Appeals`,
    },
    {
      id: 'wv-2024-circuit-contests',
      office: EIGHTH_CIRCUIT_JUDGE,
      year: 2024,
      expect: [ELECTION_DAY, { date: '2024-11-05', kind: 'general_runoff', party: null }],
      quote: `${ELECTIONS} Races on the ballot in 2024: … • Judge of the Circuit Court`,
    },
    {
      id: 'wv-2024-family-contests',
      office: ELEVENTH_FAMILY_JUDGE,
      year: 2024,
      expect: [ELECTION_DAY],
      quote: `${ELECTIONS} Races on the ballot in 2024: … • Family Court Judge`,
    },
    {
      id: 'wv-2024-magistrate-contests',
      office: KANAWHA_MAGISTRATE,
      year: 2024,
      expect: [ELECTION_DAY],
      quote: `${ELECTIONS} Races on the ballot in 2024: … • Magistrate`,
    },
  ],
  cases: [
    {
      id: 'wv-2024-supreme-certificate',
      office: SUPREME_JUSTICE,
      contest: ELECTION_DAY,
      expect: [CERTIFICATE, WRITE_IN_EXPECT],
      quote: `${FILING} … ${WRITE_IN}`,
    },
    {
      id: 'wv-2024-appeals-certificate',
      office: APPEALS_JUDGE,
      contest: ELECTION_DAY,
      expect: [CERTIFICATE],
      quote: FILING,
    },
    {
      id: 'wv-2024-circuit-certificate',
      office: EIGHTH_CIRCUIT_JUDGE,
      contest: ELECTION_DAY,
      expect: [CERTIFICATE, WRITE_IN_EXPECT],
      quote: `${FILING} … ${WRITE_IN}`,
    },
    {
      id: 'wv-2024-family-certificate',
      office: ELEVENTH_FAMILY_JUDGE,
      contest: ELECTION_DAY,
      expect: [CERTIFICATE],
      quote: FILING,
    },
    {
      id: 'wv-2024-magistrate-certificate',
      office: KANAWHA_MAGISTRATE,
      contest: ELECTION_DAY,
      expect: [CERTIFICATE],
      quote: FILING,
    },
  ],
};
