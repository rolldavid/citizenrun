// The 2025 spring election of the judges: St. Croix County's notice of the April 1, 2025 spring election, with the nomination paper dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  APPEALS_JUDGE_DISTRICT_3,
  ST_CROIX_CIRCUIT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from './offices.ts';

const ELECTION =
  'NOTICE IS HEREBY GIVEN that an election is to be held in the cities, towns, villages, wards, and election districts of St. Croix County in the State of Wisconsin, on Tuesday, April 1, 2025. The following officers are to be elected:';
const FILING =
  'The first day to circulate nomination papers is Sunday, December 1, 2024, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 7, 2025. Candidates for Department of Public Instruction and Judicial officer candidates file nomination papers and declarations of candidacy with the Wisconsin Elections Commission.';
const SUPREME =
  'One (1) Justice of the Supreme Court, for the term of ten (10) years, to succeed the present incumbent listed, whose term of office will expire on July 31, 2025:';
const APPEALS =
  'One (1) Court of Appeals Judge, for the term of six (6) years, to succeed the present incumbent listed, whose term of office will expire on July 31, 2025: COURT OF APPEALS JUDGE DISTRICT 3';
const CIRCUIT =
  'One (1) Circuit Court Judge, for the term of six (6) years, to succeed the present incumbent listed, whose terms of office will expire on July 31, 2025: SAINT CROIX COUNTY CIRCUIT COURT JUDGE BRANCH 2';
const SPRING = { date: '2025-04-01', kind: 'general', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    petitionOpens: '2024-12-01',
    closesOn: '2025-01-07',
    closesTime: '17:00',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'St. Croix County: Type A notice of the April 1, 2025 spring election',
    url: 'https://sccwi.gov/DocumentCenter/View/9610/Type-A-Notice-St-Croix-County---Spring-2025-Election-for-website',
    retrievedOn: '2026-12-14',
    sha256: 'edc8b4f5c1b2797287927f4548aa3bad9f0491a6a0dc84e466d4e75f05103349',
  },
  contests: [
    {
      id: 'wi-2025-spring-supreme',
      office: SUPREME_COURT_JUSTICE,
      year: 2025,
      expect: [SPRING],
      quote: `${ELECTION} … ${SUPREME}`,
    },
  ],
  cases: [
    {
      id: 'wi-2025-spring-supreme-papers',
      office: SUPREME_COURT_JUSTICE,
      contest: SPRING,
      expect: EXPECT,
      quote: `${SUPREME} … ${FILING}`,
    },
    {
      id: 'wi-2025-spring-appeals-papers',
      office: APPEALS_JUDGE_DISTRICT_3,
      contest: SPRING,
      expect: EXPECT,
      quote: `${APPEALS} … ${FILING}`,
    },
    {
      id: 'wi-2025-spring-circuit-papers',
      office: ST_CROIX_CIRCUIT_JUDGE,
      contest: SPRING,
      expect: EXPECT,
      quote: `${CIRCUIT} … ${FILING}`,
    },
  ],
};
