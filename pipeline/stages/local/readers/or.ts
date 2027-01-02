import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { OR_JUDGES, readOrJudges } from '../../../sources/state-local-rosters/or-judges.ts';
import {
  OR_BLUEBOOK_CITIES,
  readOrBlueBookCities,
} from '../../../sources/state-local-rosters/or-cities.ts';
import {
  OR_BLUEBOOK_COUNTIES,
  readOregonBlueBookCounties,
} from '../../../sources/state-local-rosters/or-bluebook.ts';
import { OR_ODA_SWCD, readOrOdaSwcd } from '../../../sources/state-local-rosters/or-swcd.ts';
import {
  OR_MULTNOMAH_COMMISSION,
  readMultnomahCommission,
} from '../../../sources/state-local-rosters/or-multnomah-commission.ts';
import { MULTNOMAH_PCP, readMultnomah } from '../../../sources/state-local-rosters/or-multnomah.ts';
import { MARION_PCP, readMarion } from '../../../sources/state-local-rosters/or-marion.ts';
import { LANE_PCP, readLane } from '../../../sources/state-local-rosters/or-lane.ts';
import {
  OR_BENTON_DEMOCRATIC_PCP,
  readOrBentonDemocraticPcp,
  OR_BENTON_REPUBLICAN_PCP,
  readOrBentonRepublicanPcp,
  OR_POLK_DEMOCRATIC_PCP,
  readOrPolkDemocraticPcp,
  OR_POLK_REPUBLICAN_PCP,
  readOrPolkRepublicanPcp,
  OR_UMATILLA_REPUBLICAN_PCP,
  readOrUmatillaRepublicanPcp,
  OR_TILLAMOOK_DEMOCRATIC_PCP,
  readOrTillamookDemocraticPcp,
  OR_TILLAMOOK_REPUBLICAN_PCP,
  readOrTillamookRepublicanPcp,
} from '../../../sources/state-local-rosters/county-primary-party-batch21.ts';
import {
  OR_CLATSOP_PCP,
  readOrClatsopPcp,
} from '../../../sources/state-local-rosters/county-primary-party-batch23.ts';
import {
  OR_JACKSON_DEMOCRATIC_PCP,
  readOrJacksonDemocraticPcp,
  OR_JACKSON_REPUBLICAN_PCP,
  readOrJacksonRepublicanPcp,
  OR_YAMHILL_PCP,
  readOrYamhillPcp,
} from '../../../sources/state-local-rosters/county-primary-party-batch20.ts';
import {
  OR_OGEC_OFFICIALS,
  readOrOgecOfficials,
} from '../../../sources/state-local-rosters/or-ogec-officials.ts';
import {
  OR_PORTLAND_COUNCIL,
  readPortlandCouncil,
} from '../../../sources/state-local-rosters/or-portland-council.ts';
import {
  OR_METRO_COUNCIL,
  readOrMetroCouncil,
} from '../../../sources/state-local-rosters/or-metro-council.ts';
import {
  OR_CLACKAMAS_PCP,
  readOrClackamasPcp,
} from '../../../sources/state-local-rosters/ks-or-primary-party-batch19.ts';
import {
  OR_DEMOCRATIC_OFFICERS,
  readStatePartyBatch19,
  OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  OR_OSSA_SHERIFFS,
  readOrOssaSheriffs,
} from '../../../sources/state-local-rosters/or-ossa-sheriffs.ts';
import {
  OR_ODA_SWCD_DIRECTORS,
  readOrOdaSwcdDirectors,
} from '../../../sources/state-local-rosters/or-oda-swcd-directors.ts';
import {
  OR_OPENDATA_LIBRARY_DISTRICTS,
  readOrLibraryDistricts,
} from '../../../sources/state-local-rosters/or-library-websites.ts';
import {
  LIBRARY_DISTRICT_BOARDS,
  loadLibraryDistrictTargets,
  readLibraryDistrictBoards,
} from '../../../sources/state-local-rosters/library-districts.ts';

export const READERS: readonly DirectoryReader[] = [
  [OR_PORTLAND_COUNCIL.key, readPortlandCouncil],
  [MULTNOMAH_PCP.key, readMultnomah],
  [LANE_PCP.key, readLane],
  [MARION_PCP.key, readMarion],
  [OR_BLUEBOOK_COUNTIES.key, (ctx) => readOregonBlueBookCounties(ctx)],
  [OR_BLUEBOOK_CITIES.key, (ctx) => readOrBlueBookCities(ctx)],
  [OR_ODA_SWCD_DIRECTORS.key, readOrOdaSwcdDirectors],
  [OR_OPENDATA_LIBRARY_DISTRICTS.key, readOrLibraryDistricts],
  [OR_MULTNOMAH_COMMISSION.key, readMultnomahCommission],
  [OR_JUDGES.key, readOrJudges],
  [OR_ODA_SWCD.key, (ctx) => readOrOdaSwcd(ctx)],
  [OR_OSSA_SHERIFFS.key, readOrOssaSheriffs],
  [OR_METRO_COUNCIL.key, readOrMetroCouncil],
  [OR_CLACKAMAS_PCP.key, readOrClackamasPcp],
  [OR_DEMOCRATIC_OFFICERS.key, (ctx) => readStatePartyBatch19(ctx, 'or-democratic-officers')],
  [
    OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS.key,
    (ctx) => readStatePartyBatch19(ctx, 'or-democratic-congressional-chairs'),
  ],
  [OR_JACKSON_DEMOCRATIC_PCP.key, (ctx) => readOrJacksonDemocraticPcp(ctx)],
  [OR_JACKSON_REPUBLICAN_PCP.key, (ctx) => readOrJacksonRepublicanPcp(ctx)],
  [OR_YAMHILL_PCP.key, (ctx) => readOrYamhillPcp(ctx)],
  [OR_BENTON_DEMOCRATIC_PCP.key, (ctx) => readOrBentonDemocraticPcp(ctx)],
  [OR_BENTON_REPUBLICAN_PCP.key, (ctx) => readOrBentonRepublicanPcp(ctx)],
  [OR_POLK_DEMOCRATIC_PCP.key, (ctx) => readOrPolkDemocraticPcp(ctx)],
  [OR_POLK_REPUBLICAN_PCP.key, (ctx) => readOrPolkRepublicanPcp(ctx)],
  [OR_UMATILLA_REPUBLICAN_PCP.key, (ctx) => readOrUmatillaRepublicanPcp(ctx)],
  [OR_TILLAMOOK_DEMOCRATIC_PCP.key, (ctx) => readOrTillamookDemocraticPcp(ctx)],
  [OR_TILLAMOOK_REPUBLICAN_PCP.key, (ctx) => readOrTillamookRepublicanPcp(ctx)],
  [OR_CLATSOP_PCP.key, (ctx) => readOrClatsopPcp(ctx)],
  [OR_OGEC_OFFICIALS.key, (ctx) => readOrOgecOfficials(ctx)],
  ...countyLocalDirectoryReaders('OR'),
  civicPatchVerifiedReader('OR'),
  [
    LIBRARY_DISTRICT_BOARDS.key,
    (ctx) => readLibraryDistrictBoards(ctx, 'OR', loadLibraryDistrictTargets('OR')),
  ],
];

export const GATED_READERS: readonly string[] = [
  MULTNOMAH_PCP.key,
  LANE_PCP.key,
  MARION_PCP.key,
  OR_CLACKAMAS_PCP.key,
  OR_DEMOCRATIC_OFFICERS.key,
  OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS.key,
  OR_JACKSON_DEMOCRATIC_PCP.key,
  OR_JACKSON_REPUBLICAN_PCP.key,
  OR_YAMHILL_PCP.key,
  OR_BENTON_DEMOCRATIC_PCP.key,
  OR_BENTON_REPUBLICAN_PCP.key,
  OR_POLK_DEMOCRATIC_PCP.key,
  OR_POLK_REPUBLICAN_PCP.key,
  OR_UMATILLA_REPUBLICAN_PCP.key,
  OR_TILLAMOOK_DEMOCRATIC_PCP.key,
  OR_TILLAMOOK_REPUBLICAN_PCP.key,
  OR_CLATSOP_PCP.key,
];
