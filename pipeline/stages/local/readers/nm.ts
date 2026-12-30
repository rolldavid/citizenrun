import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  NM_COUNTY_CLERKS,
  readNewMexicoCountyClerks,
} from '../../../sources/state-local-rosters/nm-clerks.ts';
import {
  NM_DEMOCRATIC_COUNTY_OFFICERS,
  readNmDemocraticCountyOfficers,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  NM_DISTRICT_JUDGES,
  readNmDistrictJudges,
} from '../../../sources/state-local-rosters/nm-district-judges.ts';
import {
  NM_METRO_JUDGES,
  readNmMetroJudges,
} from '../../../sources/state-local-rosters/nm-metro-judges.ts';
import {
  NM_APPELLATE_JUDGES,
  readNmAppellateJudges,
} from '../../../sources/state-local-rosters/nm-appellate-judges.ts';
import {
  NM_MUNICIPAL_WEBSITES,
  readNmMunicipalWebsites,
} from '../../../sources/state-local-rosters/nm-municipal-websites.ts';
import {
  NM_ALBUQUERQUE_COUNCIL,
  readNmAlbuquerqueCouncil,
} from '../../../sources/state-local-rosters/nm-albuquerque-council.ts';
import {
  NM_COUNTIES_OFFICERS,
  readNmCountiesOfficers,
} from '../../../sources/state-local-rosters/nm-counties-officers.ts';
import {
  NM_COUNTIES_COMMISSIONERS,
  readNmCountiesCommissioners,
} from '../../../sources/state-local-rosters/nm-counties-commissioners.ts';
import {
  NM_OSA_ROSTERS_KEY,
  readNmOsaRosters,
} from '../../../sources/audit-rosters/nm-osa-rosters.ts';

export const READERS: readonly DirectoryReader[] = [
  [NM_COUNTY_CLERKS.key, (ctx) => readNewMexicoCountyClerks(ctx)],
  [NM_APPELLATE_JUDGES.key, readNmAppellateJudges],
  [NM_MUNICIPAL_WEBSITES.key, readNmMunicipalWebsites],
  [NM_COUNTIES_OFFICERS.key, readNmCountiesOfficers],
  [NM_COUNTIES_COMMISSIONERS.key, readNmCountiesCommissioners],
  [NM_ALBUQUERQUE_COUNCIL.key, readNmAlbuquerqueCouncil],
  [NM_DISTRICT_JUDGES.key, (ctx) => readNmDistrictJudges(ctx)],
  [NM_METRO_JUDGES.key, (ctx) => readNmMetroJudges(ctx)],
  [NM_DEMOCRATIC_COUNTY_OFFICERS.key, (ctx) => readNmDemocraticCountyOfficers(ctx)],
  [NM_OSA_ROSTERS_KEY, (ctx) => readNmOsaRosters(ctx)],
  civicPatchVerifiedReader('NM'),
];

export const GATED_READERS: readonly string[] = [NM_DEMOCRATIC_COUNTY_OFFICERS.key];
