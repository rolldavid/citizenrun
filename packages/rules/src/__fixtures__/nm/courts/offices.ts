// The court offices New Mexico's courts fixtures run the module on, as data/templates/nm/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const PARTISAN = {
  partisan: true,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  trackSet: 'nm_court_partisan',
} as const;

/** The Court of Appeals: ten judges elected statewide (NMSA 1978, § 34-5-1). */
export const COURT_OF_APPEALS: FixtureOffice = {
  ...PARTISAN,
  templateKey: 'court-of-appeals',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  termYears: 8,
  schedule: 'nm_court_judicial',
};

/** The First Judicial District Court: Santa Fe, Rio Arriba and Los Alamos (§ 34-6-1(A)). */
export const DISTRICT_COURT_FIRST: FixtureOffice = {
  ...PARTISAN,
  templateKey: 'district-court-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  termYears: 6,
  schedule: 'nm_court_judicial',
};

/** The Bernalillo County Metropolitan Court (§ 34-8A-8). */
export const METROPOLITAN_COURT: FixtureOffice = {
  ...PARTISAN,
  templateKey: 'metropolitan-court',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '35001',
  termYears: 4,
  schedule: 'nm_court_judicial',
};

/** The Santa Fe magistrate district: four magistrates (§ 35-1-29). */
export const MAGISTRATE_SANTA_FE: FixtureOffice = {
  ...PARTISAN,
  templateKey: 'magistrate-court-santa-fe',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '35049',
  termYears: 4,
  schedule: 'nm_court_magistrate',
};

/** The probate judge of Santa Fe County (§ 34-7-1). */
export const PROBATE_SANTA_FE: FixtureOffice = {
  ...PARTISAN,
  templateKey: 'probate-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '35049',
  termYears: 4,
  schedule: 'nm_court_probate',
};
