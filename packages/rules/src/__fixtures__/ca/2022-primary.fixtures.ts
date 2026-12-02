import type { RulesFixture } from '../../types.ts';
import { STATE_HOUSE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'June 7, 2022, Statewide Direct Primary Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2022-primary/primary-election-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: '649a6a4c43de43a67b92de2faea26125426bdb981a5ddff2cb2f322b3adb9a8e',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2022-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2022-06-07', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-02-14', closesOn: '2022-03-11', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2022-04-11', closesOn: '2022-05-24' },
      ],
      quote:
        '2/14/22 24. DECLARATION OF CANDIDACY AND NOMINATION PAPERS to … 3/11/22 … (E-113 to E-88) … 3/11/22 47. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — (E-88) FILING DEADLINE [5:00 p.m.] No later than 5:00 p.m. on this d ay … 4/11/22 70. STATEMENT OF WRITE-IN CANDIDACY AND NOMINATION to PAPERS 5/24/22 … (E-57 to E-14) … 6/7/22 113. PRIMARY ELECTION DAY',
    },
  ],
};
