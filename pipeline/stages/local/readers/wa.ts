import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { WA_COURTS, readWaCourts } from '../../../sources/state-local-rosters/wa-courts.ts';
import { WA_RACE_LIST, readWaRaceList } from '../../../sources/state-local-rosters/wa-race-list.ts';
import {
  WA_PDC_OFFICIALS,
  readWaPdcOfficials,
} from '../../../sources/state-local-rosters/wa-pdc-officials.ts';
import {
  waElectedSources,
  readWaElected,
} from '../../../sources/state-local-rosters/wa-elected.ts';
import { WA_EV_PCOS, readWaEvPcos } from '../../../sources/state-local-rosters/ev-party-batch21.ts';
import {
  WA_LD38_DEMOCRATIC_PCOS,
  readWaLd38DemocraticPcos,
} from '../../../sources/state-local-rosters/wa-party-batch3.ts';
import {
  WA_KING_LD37_DEM_PCOS,
  readKingLd37Pcos,
  WA_WHATCOM_DEM_PCOS,
  readWhatcomPcos,
  WA_WALLAWALLA_DEM_PCOS,
  readWallaWallaPcos,
} from '../../../sources/state-local-rosters/wa-party-batch2.ts';
import {
  WA_ISLAND_REPUBLICAN_PCOS,
  readIslandRepublicanPcos,
} from '../../../sources/state-local-rosters/wa-party-batch5.ts';
import {
  CLARK_PCOS,
  readClark,
  CLARK_DEMOCRATIC_PCOS,
  readClarkDemocratic,
} from '../../../sources/state-local-rosters/wa-clark.ts';
import { CLALLAM_PCOS, readClallam } from '../../../sources/state-local-rosters/wa-pco.ts';
import {
  WA_KITSAP_DEMOCRATIC_PCOS,
  readKitsapDemocraticPcos,
} from '../../../sources/state-local-rosters/wa-party-batch4.ts';
import {
  WA_SOS_COUNTY_OFFICES,
  readWashingtonCountyOffices,
  WA_MRSC_PROFILES,
  readWashingtonMrsc,
} from '../../../sources/state-local-rosters/wa.ts';
import {
  WA_DOR_COUNTY_WEBSITES,
  readWaDorCountyWebsites,
} from '../../../sources/state-local-rosters/wa-dor-county-websites.ts';
import {
  WA_CONSERVATION_DISTRICTS,
  readWaConservationDistricts,
} from '../../../sources/state-local-rosters/wa-conservation.ts';
import {
  WA_SEATTLE_COUNCIL,
  readWaSeattleCouncil,
} from '../../../sources/state-local-rosters/wa-seattle-council.ts';
import {
  WA_TACOMA_COUNCIL,
  readWaTacomaCouncil,
} from '../../../sources/state-local-rosters/wa-tacoma-council.ts';
import {
  WA_SCC_CONSERVATION_DISTRICTS,
  readWaSccConservationDistricts,
} from '../../../sources/state-local-rosters/wa-scc-conservation-districts.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../../../sources/state-local-rosters/county-office-pages.ts';
import {
  WA_WAPA_PROSECUTORS,
  readWaWapaProsecutors,
} from '../../../sources/state-local-rosters/wa-wapa-prosecutors.ts';
import {
  WA_OSPI_SCHOOL_WEBSITES,
  readWaOspiSchoolWebsites,
} from '../../../sources/state-local-rosters/wa-school-websites.ts';
import {
  WA_WACO_OFFICERS,
  readWaWacoOfficers,
} from '../../../sources/state-local-rosters/wa-waco-officers.ts';
import {
  WA_KING_COUNCIL,
  readWaKingCouncil,
} from '../../../sources/state-local-rosters/wa-king-council.ts';
import {
  WA_REPUBLICAN_COUNTY_OFFICERS,
  readWaRepublicanCountyOfficers,
} from '../../../sources/state-local-rosters/wa-party-batch6.ts';
import {
  WA_AWC_MUNICIPAL,
  readWaAwcMunicipal,
} from '../../../sources/state-local-rosters/wa-awc-municipal.ts';

export const READERS: readonly DirectoryReader[] = [
  [WA_SOS_COUNTY_OFFICES.key, (ctx) => readWashingtonCountyOffices(ctx)],
  [WA_DOR_COUNTY_WEBSITES.key, readWaDorCountyWebsites],
  [WA_SCC_CONSERVATION_DISTRICTS.key, readWaSccConservationDistricts],
  [WA_OSPI_SCHOOL_WEBSITES.key, readWaOspiSchoolWebsites],
  [WA_PDC_OFFICIALS.key, (ctx) => readWaPdcOfficials(ctx)],
  [WA_RACE_LIST.key, (ctx) => readWaRaceList(ctx)],
  [WA_CONSERVATION_DISTRICTS.key, readWaConservationDistricts],
  [WA_SEATTLE_COUNCIL.key, readWaSeattleCouncil],
  [WA_TACOMA_COUNCIL.key, readWaTacomaCouncil],
  [WA_MRSC_PROFILES.key, () => Promise.resolve(readWashingtonMrsc())],
  [CLALLAM_PCOS.key, readClallam],
  [CLARK_PCOS.key, readClark],
  [CLARK_DEMOCRATIC_PCOS.key, readClarkDemocratic],
  [WA_COURTS.key, (ctx) => readWaCourts(ctx)],
  [WA_KING_LD37_DEM_PCOS.key, readKingLd37Pcos],
  [WA_WHATCOM_DEM_PCOS.key, readWhatcomPcos],
  [WA_WALLAWALLA_DEM_PCOS.key, readWallaWallaPcos],
  [WA_LD38_DEMOCRATIC_PCOS.key, readWaLd38DemocraticPcos],
  [WA_KITSAP_DEMOCRATIC_PCOS.key, readKitsapDemocraticPcos],
  [WA_REPUBLICAN_COUNTY_OFFICERS.key, readWaRepublicanCountyOfficers],
  [WA_ISLAND_REPUBLICAN_PCOS.key, readIslandRepublicanPcos],
  [WA_WACO_OFFICERS.key, readWaWacoOfficers],
  [WA_KING_COUNCIL.key, readWaKingCouncil],
  [WA_WAPA_PROSECUTORS.key, readWaWapaProsecutors],
  [WA_EV_PCOS.key, (ctx) => readWaEvPcos(ctx)],
  [WA_AWC_MUNICIPAL.key, (ctx) => readWaAwcMunicipal(ctx)],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'WA')],
  ...waElectedSources.map((s): DirectoryReader => [s.key, (ctx) => readWaElected(ctx, s)]),
  ...countyLocalDirectoryReaders('WA'),
  civicPatchVerifiedReader('WA'),
];

export const GATED_READERS: readonly string[] = [
  CLALLAM_PCOS.key,
  CLARK_PCOS.key,
  CLARK_DEMOCRATIC_PCOS.key,
  WA_KING_LD37_DEM_PCOS.key,
  WA_WHATCOM_DEM_PCOS.key,
  WA_WALLAWALLA_DEM_PCOS.key,
  WA_LD38_DEMOCRATIC_PCOS.key,
  WA_KITSAP_DEMOCRATIC_PCOS.key,
  WA_ISLAND_REPUBLICAN_PCOS.key,
  WA_EV_PCOS.key,
  ...waElectedSources.map((s) => s.key),
];
