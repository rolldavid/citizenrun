// The judicial offices the courts family's fixtures run the rules on, with every OfficeRef key the
// part reads: Chittenden County (50007) and Westford town in it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyJudge(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'county',
    schedule: 'vt_court_four_year',
    trackSet: 'vt_court_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '50007',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const ASSISTANT_JUDGE = countyJudge('assistant-judges');
export const PROBATE_JUDGE = countyJudge('probate-judge');

export const JUSTICE_OF_THE_PEACE: FixtureOffice = {
  templateKey: 'justices-of-the-peace-town-2000',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'township',
  schedule: 'vt_court_jp',
  trackSet: 'vt_court_jp',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '50007',
  partisan: true,
  payAnnualCents: null,
  population: 2109,
};

/** The county judges: elected together for four years on one cycle. */
export const COUNTY_JUDGES: readonly FixtureOffice[] = [ASSISTANT_JUDGE, PROBATE_JUDGE];
