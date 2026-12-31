import type { DirectoryReader } from './types.ts';
import { NV_DOUGLAS_GID_READERS } from '../../../sources/state-local-rosters/nv-douglas-gids.ts';
import {
  NV_SCHOOL_WEBSITES,
  readNvSchoolWebsites,
} from '../../../sources/state-local-rosters/nv-school-websites.ts';
import {
  NV_CLARK_COMMISSION,
  readClarkCommission,
} from '../../../sources/state-local-rosters/nv-clark-commission.ts';
import {
  NV_CLARK_ELECTED_OFFICIALS,
  readNvClarkElectedOfficials,
} from '../../../sources/state-local-rosters/nv-clark-elected.ts';
import {
  NV_ETHICS_ACKNOWLEDGMENTS,
  readNvEthicsAcknowledgments,
} from '../../../sources/state-local-rosters/nv-ethics-acknowledgments.ts';
import {
  NV_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  readNvDemocraticStateCentralCommittee,
  NV_REPUBLICAN_COUNTY_CHAIRS,
  readNvRepublicanCountyChairs,
} from '../../../sources/state-local-rosters/state-party-batch20.ts';
import {
  NV_LAS_VEGAS_COUNCIL,
  readLasVegasCouncil,
} from '../../../sources/state-local-rosters/nv-las-vegas-council.ts';
import {
  NV_NACO_OFFICIALS,
  readNvNacoOfficials,
} from '../../../sources/state-local-rosters/nv-naco-officials.ts';
import {
  NV_LEAGUE_MUNICIPAL,
  readNvLeagueMunicipal,
} from '../../../sources/state-local-rosters/nv-league-municipal.ts';
import {
  NV_CONSERVATION_REPORTS,
  readNvConservationReports,
} from '../../../sources/state-local-rosters/nv-conservation-reports.ts';
import {
  NV_MCGILL_RUTH_WATER,
  readNvMcgillRuthWater,
} from '../../../sources/state-local-rosters/small-public-rosters.ts';
import {
  NV_EUREKA_DISTRICTS,
  NV_MINERAL_DISTRICT_RESULTS,
  readNvEurekaDistricts,
  readNvMineralDistrictResults,
} from '../../../sources/state-local-rosters/nv-mineral-eureka.ts';

export const READERS: readonly DirectoryReader[] = [
  [NV_CLARK_COMMISSION.key, readClarkCommission],
  [NV_CLARK_ELECTED_OFFICIALS.key, (ctx) => readNvClarkElectedOfficials(ctx)],
  [NV_ETHICS_ACKNOWLEDGMENTS.key, readNvEthicsAcknowledgments],
  [NV_LAS_VEGAS_COUNCIL.key, readLasVegasCouncil],
  [NV_SCHOOL_WEBSITES.key, (ctx) => readNvSchoolWebsites(ctx)],
  [NV_NACO_OFFICIALS.key, (ctx) => readNvNacoOfficials(ctx)],
  [NV_LEAGUE_MUNICIPAL.key, readNvLeagueMunicipal],
  [NV_CONSERVATION_REPORTS.key, (ctx) => readNvConservationReports(ctx)],
  [NV_MINERAL_DISTRICT_RESULTS.key, readNvMineralDistrictResults],
  [NV_EUREKA_DISTRICTS.key, readNvEurekaDistricts],
  [NV_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key, (ctx) => readNvDemocraticStateCentralCommittee(ctx)],
  [NV_REPUBLICAN_COUNTY_CHAIRS.key, (ctx) => readNvRepublicanCountyChairs(ctx)],
  ...NV_DOUGLAS_GID_READERS,
  [NV_MCGILL_RUTH_WATER.key, (ctx) => readNvMcgillRuthWater(ctx)],
];

export const GATED_READERS: readonly string[] = [];
