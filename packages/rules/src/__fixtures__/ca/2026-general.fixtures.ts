import type { RulesFixture } from '../../types.ts';
import { COURT_OF_APPEAL } from './offices.ts';

const ELECTION_DAY = '11/3/26 92. GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'November 3, 2026, General Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2026-primary/election-guide/section-07-general-election-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: '64ab434ea2cf5480322ef8f98462723f3a9224f86b1f7b681c9c0e7dcf5c6638',
  },
  contests: [
    {
      id: 'ca-2026-court-of-appeal-contests',
      office: COURT_OF_APPEAL,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: `${ELECTION_DAY} (E) The polls shall be open throughout the state from 7:00 a.m. to 8:00 p.m. on this`,
    },
  ],
  cases: [
    {
      id: 'ca-2026-general-court-of-appeal',
      office: COURT_OF_APPEAL,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2026-08-15' }],
      quote: `8/15/26* 41. DECLARATION OF CANDIDACY — SUPREME AND APPELLATE (E-80) COURTS — DEADLINE [Date fixed by law] Last day for a justice of the Supreme or Appellate Court, who must stand for … retention at the general election, to file with the Secretary of State a declaration of … candidacy and pay the nonrefundable filing fee. … *Deadline falls on a weekend or state holiday; it does not move forward to the next business day. … ${ELECTION_DAY}`,
    },
  ],
};
