// The 2026 spring election of the judges: St. Croix County's notice of the April 7, 2026 spring election, with the nomination paper dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { ST_CROIX_CIRCUIT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTION =
  'An election is to be held in the cities, towns, villages, wards, and election districts of St. Croix County, Wisconsin, on Tuesday, April 7, 2026. The following officers are to be elected:';
const FILING =
  'The first day to circulate nomination papers is Monday, December 1, 2025, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 6, 2026. Candidates for Justice of the Supreme Court and Circuit Court Judge file nomination papers and declaration of candidacy with the Wisconsin Elections Commission.';
const SUPREME =
  'ONE JUSTICE OF THE SUPREME COURT, for the term of ten (10) years, to succeed the present incumbent listed, whose term of office will expire on July 31, 2026.';
const CIRCUIT =
  'ONE CIRCUIT COURT JUDGE, for the term of six (6) years, to succeed the present incumbent listed, whose terms of office will expire on July 31, 2026: SAINT CROIX COUNTY CIRCUIT COURT JUDGE BRANCH 1';
const SPRING = { date: '2026-04-07', kind: 'general', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    petitionOpens: '2025-12-01',
    closesOn: '2026-01-06',
    closesTime: '17:00',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'St. Croix County: Type A notice of the April 7, 2026 spring election',
    url: 'https://sccwi.gov/DocumentCenter/View/10256/Type-A-Notice-St-Croix-County-for-website---Spring-2026',
    retrievedOn: '2026-12-14',
    sha256: '6edd1349bf26e6714c8fc790940a0523509c1a37b53fe25ef74475d4ee0eb979',
  },
  contests: [
    {
      id: 'wi-2026-spring-supreme',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [SPRING],
      quote: `${ELECTION} … ${SUPREME}`,
    },
    {
      id: 'wi-2026-spring-circuit',
      office: ST_CROIX_CIRCUIT_JUDGE,
      year: 2026,
      expect: [SPRING],
      quote: `${ELECTION} … ${CIRCUIT}`,
    },
  ],
  cases: [
    {
      id: 'wi-2026-spring-supreme-papers',
      office: SUPREME_COURT_JUSTICE,
      contest: SPRING,
      expect: EXPECT,
      quote: `${SUPREME} … ${FILING}`,
    },
    {
      id: 'wi-2026-spring-circuit-papers',
      office: ST_CROIX_CIRCUIT_JUDGE,
      contest: SPRING,
      expect: EXPECT,
      quote: `${CIRCUIT} … ${FILING}`,
    },
  ],
};
