import type { RulesFixture } from '../../types.ts';
import { COURT_OF_APPEAL } from './offices.ts';

const ELECTION_DAY = '11/8/22 89. GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'November 8, 2022, General Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2022-general/general-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: '68483379a8e9ee4345360c8772637f0f57732a250a48b0a9cfd9c5a1d1914617',
  },
  contests: [
    {
      id: 'ca-2022-court-of-appeal-contests',
      office: COURT_OF_APPEAL,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: `${ELECTION_DAY} (E) On this date, the polls shall be open throughout the state from 7:00 a.m. to 8:00`,
    },
  ],
  cases: [
    {
      id: 'ca-2022-general-court-of-appeal',
      office: COURT_OF_APPEAL,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2022-08-15' }],
      quote: `8/15/22 35. DECLARATION OF CANDIDACY — SUPREME AND APPELLATE (E-85) COURTS — DEADLINE Last day for a justice of the Supreme or Appellate Court, who must stand for … retention at the general election, to file with the Secretary of State a declaration … of candidacy and pay the nonrefundable filing fee. … ${ELECTION_DAY}`,
    },
  ],
};
