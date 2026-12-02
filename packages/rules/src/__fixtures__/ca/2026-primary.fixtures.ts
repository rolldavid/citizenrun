import type { RulesFixture } from '../../types.ts';
import { STATE_HOUSE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'June 2, 2026, Statewide Direct Primary Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2026-primary/primary-election-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'b781b336a280be360f841616dcf6e2c2c6b738a1667706103241e1885cba3c2f',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2026-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2026-06-02', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-02-09', closesOn: '2026-03-06', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2026-04-06', closesOn: '2026-05-19' },
      ],
      quote:
        '2/9/26 25. DECLARATION OF CANDIDACY AND NOMINATION PAPERS to … 3/6/26 … (E-113 to E-88) … 3/6/26 50. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — (E-88) FILING DEADLINE [5:00 p.m.] No later than 5:00 p.m. on this day … 4/6/26 75. STATEMENT OF WRITE-IN CANDIDACY AND NOMINATION to PAPERS 5/19/26 … (E-57 to E-14) … 6/2/26 117. PRIMARY ELECTION DAY',
    },
  ],
};
