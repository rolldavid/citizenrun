// The judicial offices the courts family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** The Supreme Court's one statewide office of five staggered seats. */
export const SUPREME: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  schedule: 'nd_court_supreme',
  trackSet: 'nd_court_judicial',
  termYears: 10,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 20724900,
  population: null,
};

/** One judgeship of a judicial district (N.D. Sup. Ct. Admin. R. 7(a)), on its county union. */
export function districtJudge(district: string, judgeship: number): FixtureOffice {
  return {
    templateKey: `district-judge-${district}-${String(judgeship)}`,
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'state',
    schedule: 'nd_court_district',
    trackSet: 'nd_court_judicial',
    termYears: 6,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: 18436600,
    population: null,
  };
}

export const EAST_CENTRAL_1 = districtJudge('east-central', 1);
export const EAST_CENTRAL_2 = districtJudge('east-central', 2);
export const EAST_CENTRAL_8 = districtJudge('east-central', 8);
export const EAST_CENTRAL_10 = districtJudge('east-central', 10);
export const SOUTH_CENTRAL_1 = districtJudge('south-central', 1);
export const SOUTH_CENTRAL_6 = districtJudge('south-central', 6);
export const SOUTH_CENTRAL_9 = districtJudge('south-central', 9);
export const SOUTH_CENTRAL_10 = districtJudge('south-central', 10);
