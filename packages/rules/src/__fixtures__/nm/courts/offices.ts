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

/** Los Alamos County's municipal judge, a county office on the primary ballot (§ 35-14-1(A)). */
export const MUNICIPAL_LOS_ALAMOS: FixtureOffice = {
  ...PARTISAN,
  templateKey: 'municipal-judge-los-alamos',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '35028',
  termYears: 4,
  schedule: 'nm_court_county_municipal',
};

const NONPARTISAN = {
  partisan: false,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'city',
  countyGeoid: null,
} as const;

/** A municipal judge elected at the regular local elections of 2025, 2029, ... (§ 35-14-4(A)). */
export const MUNICIPAL_LOCAL_2025: FixtureOffice = {
  ...NONPARTISAN,
  templateKey: 'municipal-judge-local-2025-1',
  termYears: 4,
  schedule: 'nm_court_muni_local_2025',
  trackSet: 'nm_court_muni_local_filing',
};

/** A municipal judge elected at the regular local elections of 2023, 2027, ... */
export const MUNICIPAL_LOCAL_2027: FixtureOffice = {
  ...NONPARTISAN,
  templateKey: 'municipal-judge-local-2027-1',
  termYears: 4,
  schedule: 'nm_court_muni_local_2027',
  trackSet: 'nm_court_muni_local_filing',
};

/** Las Cruces's municipal judges, one or more elected at each regular local election. */
export const MUNICIPAL_LOCAL_EVERY: FixtureOffice = {
  ...NONPARTISAN,
  templateKey: 'municipal-judges-local-every',
  termYears: null,
  schedule: 'nm_court_muni_local',
  trackSet: 'nm_court_muni_local_filing',
};

/** A municipal judge elected at the municipal officer elections of 2026, 2030, ... */
export const MUNICIPAL_OFFICER_2026: FixtureOffice = {
  ...NONPARTISAN,
  templateKey: 'municipal-judge-officer-2026',
  termYears: 4,
  schedule: 'nm_court_muni_officer_2026',
  trackSet: 'nm_court_muni_officer_filing',
};
