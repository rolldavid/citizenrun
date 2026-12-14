// The 2024 spring election of the judges: Clark County's notice of the 2024 presidential preference vote and spring election, with the nomination paper dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_JUDGE_DISTRICT_4, CLARK_CIRCUIT_JUDGE } from './offices.ts';

const ELECTION =
  'NOTICE IS HEREBY GIVEN that an election is to be held in the towns, villages, cities, wards, and election districts of Clark County , on Tuesday, April 2, 2024. The following officers are to be elected:';
const FILING =
  'The first day to circulate nomination papers is December 1, 2023, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 2, 2024. Candidates for Judicial Offices file with the Wisconsin Elections Commission.';
const APPEALS =
  'One Court of Appeals Judge, for the term of six (6) years, to succeed the present incumbent listed, whose term of office will expire on July 31, 2024: District IV';
const CIRCUIT =
  'One Circuit Court Judge, for the term of six (6) years, to succeed the present incumbent listed, whose term of office will expire on July 31, 2024: … Clark County Circuit Court Judge Branch 1';
const SPRING = { date: '2024-04-02', kind: 'general', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    petitionOpens: '2023-12-01',
    closesOn: '2024-01-02',
    closesTime: '17:00',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Clark County: Notice of presidential preference vote and spring election, April 2, 2024',
    url: 'https://www.clarkcountywi.gov/_files/ugd/02a99f_6befb03c43b544dca25143d3c271f9bb.pdf',
    retrievedOn: '2026-12-14',
    sha256: '3e3c7ccd5f1edc7474fba0c87450786e18da261a8b637b2a079aeef9b61677b7',
  },
  contests: [
    {
      id: 'wi-2024-spring-appeals',
      office: APPEALS_JUDGE_DISTRICT_4,
      year: 2024,
      expect: [SPRING],
      quote: `${ELECTION} … ${APPEALS}`,
    },
    {
      id: 'wi-2024-spring-circuit',
      office: CLARK_CIRCUIT_JUDGE,
      year: 2024,
      expect: [SPRING],
      quote: `${ELECTION} … ${CIRCUIT}`,
    },
  ],
  cases: [
    {
      id: 'wi-2024-spring-appeals-papers',
      office: APPEALS_JUDGE_DISTRICT_4,
      contest: SPRING,
      expect: EXPECT,
      quote: `${APPEALS} … ${FILING}`,
    },
    {
      id: 'wi-2024-spring-circuit-papers',
      office: CLARK_CIRCUIT_JUDGE,
      contest: SPRING,
      expect: EXPECT,
      quote: `${CIRCUIT} … ${FILING}`,
    },
  ],
};
