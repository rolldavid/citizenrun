// The Secretary of State's 2022 guide "How to Become a Candidate": the partisan filing deadline of
// noon, Wednesday, June 1, and the independent deadline of noon, Monday, August 1, for the offices
// it names, elected district court judges and district magistrate judges among them.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2022, electedYear } from './calendars.ts';
import { PARTISAN_FILERS, SEDGWICK_JUDGE } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DATES =
  'TUESDAY, AUGUST 2 | Primary Election TUESDAY, NOVEMBER 8 | General Election';
const PARTISAN = 'WEDNESDAY, JUNE 1 (12:00 p.m.) | Partisan candidate filing deadline';
const INDEPENDENT = 'MONDAY, AUGUST 1 (12:00 p.m.) | Independent candidate filing deadline';

function cases(office: FixtureOffice): RulesFixture['cases'] {
  const id = `ks-2022-${office.templateKey}`;
  return [
    {
      id: `${id}-primary`,
      office,
      contest: { date: '2022-08-02', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', closesOn: '2022-06-01', closesTime: '12:00', petitionDue: '2022-06-01' },
      ],
      quote: PARTISAN,
    },
    {
      id: `${id}-general`,
      office,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2022-08-01', closesTime: '12:00', petitionDue: '2022-08-01' },
      ],
      quote: INDEPENDENT,
    },
  ];
}

export const fixture: RulesFixture = {
  state: 'KS',
  source: GUIDE_2022,
  contests: [
    {
      id: 'ks-2022-district-judge-district-18-contests',
      office: SEDGWICK_JUDGE,
      year: 2022,
      expect: electedYear('2022-08-02', '2022-11-08'),
      quote: DATES,
    },
  ],
  cases: PARTISAN_FILERS.flatMap(cases),
};
