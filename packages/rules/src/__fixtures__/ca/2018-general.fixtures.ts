import type { RulesFixture } from '../../types.ts';
import { COURT_OF_APPEAL } from './offices.ts';

const ELECTION_DAY = '11/6/18 (E) 88 General Election Day';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'November 6, 2018, General Election Calendar',
    url: 'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/general-election-november-6-2018/general-election-calendar',
    retrievedOn: '2026-12-02',
    sha256: 'ba5bc4ba22d5134ccd3a6be9228c8a8bc79f47221b222a381b1557309073f530',
  },
  contests: [
    {
      id: 'ca-2018-court-of-appeal-contests',
      office: COURT_OF_APPEAL,
      year: 2018,
      expect: [{ date: '2018-11-06', kind: 'retention', party: null }],
      quote: `${ELECTION_DAY} On this date, the polls shall be open throughout the state from 7:00 a.m. to 8:00 p.m.`,
    },
  ],
  cases: [
    {
      id: 'ca-2018-general-court-of-appeal',
      office: COURT_OF_APPEAL,
      contest: { date: '2018-11-06', kind: 'retention', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2018-08-15' }],
      quote: `8/15/18 (E-83) 35 Declaration of Candidacy — Supreme and Appellate Courts — Deadline Last day for a justice of the Supreme or Appellate Court, who must stand for retention at the general election, to file with the Secretary of State a declaration of candidacy and pay the nonrefundable filing fee. … ${ELECTION_DAY}`,
    },
  ],
};
