import type { RulesFixture } from '../../types.ts';
import { STATE_HOUSE, SUPERIOR_COURT_THURSTON } from './offices.ts';

const FILING_WEEK =
  'Monday, May 01, 2028 Official candidate filing week opens … Friday, May 05, 2028 Final day for all candidates to file for office … Monday, May 08, 2028 Candidate withdrawal deadline';
const PRIMARY_DAY = 'Tuesday, August 01, 2028 Primary';
const GENERAL_DAY = 'Tuesday, November 07, 2028 General Election';
const ELECTION_DATES = `${PRIMARY_DAY} … ${GENERAL_DAY}`;
const GENERAL_FILING = `${FILING_WEEK} … ${GENERAL_DAY}`;

const PRIMARY = { date: '2028-08-01', kind: 'primary', party: null } as const;
const GENERAL = { date: '2028-11-07', kind: 'general', party: null } as const;
const WEEK = [
  {
    track: 'nonpartisan',
    opensOn: '2028-05-01',
    closesOn: '2028-05-05',
    withdrawalDeadline: '2028-05-08',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'WA',
  source: {
    title: 'Elections Calendar',
    url: 'https://www.sos.wa.gov/elections/calendar',
    retrievedOn: '2026-12-04',
    sha256: '4f7f7812727159b64288a4e2b0a4d1f1694fee8920295799f09ddea958d765dc',
  },
  contests: [
    {
      id: 'wa-2028-superior-court-judge-contests',
      office: SUPERIOR_COURT_THURSTON,
      year: 2028,
      expect: [PRIMARY, GENERAL],
      quote: ELECTION_DATES,
    },
    {
      id: 'wa-2028-state-house-contests',
      office: STATE_HOUSE,
      year: 2028,
      expect: [PRIMARY, GENERAL],
      quote: ELECTION_DATES,
    },
  ],
  cases: [
    {
      id: 'wa-2028-superior-court-judge',
      office: SUPERIOR_COURT_THURSTON,
      contest: GENERAL,
      expect: WEEK,
      quote: GENERAL_FILING,
    },
    {
      id: 'wa-2028-state-house',
      office: STATE_HOUSE,
      contest: GENERAL,
      expect: WEEK,
      quote: GENERAL_FILING,
    },
  ],
};
