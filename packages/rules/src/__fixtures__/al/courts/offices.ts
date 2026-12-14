// The court offices Alabama's courts fixtures run the part on, as data/templates/al/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const STATEWIDE = {
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  termYears: 6,
  schedule: 'al_court_judicial',
  trackSet: 'al_court_state',
} as const;

/** The eight associate justices of the Supreme Court, elected statewide (Ala. Code § 12-2-1). */
export const ASSOCIATE_JUSTICE: FixtureOffice = {
  ...STATEWIDE,
  templateKey: 'supreme-court-associate-justice',
  officeTypeId: 'state-appellate-judge',
};

/** The 26 circuit judges of the Tenth Judicial Circuit, Jefferson County (§§ 12-11-2, 12-17-20). */
export const CIRCUIT_JUDGE_TENTH: FixtureOffice = {
  ...STATEWIDE,
  templateKey: 'circuit-judge-circuit-10',
  officeTypeId: 'trial-judge',
};

/** The judge of probate of Jefferson County, a county office (§ 12-13-30). */
export const PROBATE_JUDGE_JEFFERSON: FixtureOffice = {
  templateKey: 'probate-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '01073',
  partisan: true,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  termYears: 6,
  schedule: 'al_court_judicial',
  trackSet: 'al_court_county',
};
