import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  AZ_APPELLATE_JUDGES,
  readAzAppellateJudges,
} from '../../../sources/state-local-rosters/az-appellate-judges.ts';
import {
  AZ_MARICOPA_JUDGES,
  readAzMaricopaJudges,
} from '../../../sources/state-local-rosters/az-maricopa-judges.ts';
import {
  AZ_MARICOPA_SUPERVISORS,
  readMaricopaSupervisors,
} from '../../../sources/state-local-rosters/az-maricopa-supervisors.ts';
import {
  AZ_TUCSON_COUNCIL,
  readTucsonCouncil,
} from '../../../sources/state-local-rosters/az-tucson-council.ts';
import {
  AZ_CHANDLER_COUNCIL,
  readChandlerCouncil,
} from '../../../sources/state-local-rosters/az-chandler-council.ts';
import {
  AZ_SCOTTSDALE_COUNCIL,
  readScottsdaleCouncil,
} from '../../../sources/state-local-rosters/az-scottsdale-council.ts';
import {
  AZ_MARICOPA_REPUBLICAN_LD_CHAIRS,
  readMaricopaRepublicanLdChairs,
} from '../../../sources/state-local-rosters/az-party-batch14.ts';
import {
  AZ_ASA_SHERIFFS,
  readAzAsaSheriffs,
} from '../../../sources/state-local-rosters/az-asa-sheriffs.ts';
import {
  AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN,
  readEvPartyBatch19,
} from '../../../sources/state-local-rosters/ev-party-batch19.ts';
import {
  AZ_AZLEAGUE_MUNICIPAL,
  readAzAzleagueMunicipal,
} from '../../../sources/state-local-rosters/az-azleague-municipal.ts';
import {
  AZ_MESA_COUNCIL,
  readAzMesaCouncil,
} from '../../../sources/state-local-rosters/az-mesa-council.ts';
import {
  AZ_COCHISE_PRECINCT_COMMITTEEMEN,
  AZ_GILA_PRECINCT_COMMITTEEMEN,
  AZ_GREENLEE_PRECINCT_COMMITTEEMEN,
  AZ_LA_PAZ_PRECINCT_COMMITTEEMEN,
  AZ_MARICOPA_PRECINCT_COMMITTEEMEN,
  AZ_PIMA_PRECINCT_COMMITTEEMEN,
  AZ_PINAL_PRECINCT_COMMITTEEMEN,
  AZ_YUMA_PRECINCT_COMMITTEEMEN,
  readAzCochisePrecinctCommitteemen,
  readAzGilaPrecinctCommitteemen,
  readAzGreenleePrecinctCommitteemen,
  readAzLaPazPrecinctCommitteemen,
  readAzMaricopaPrecinctCommitteemen,
  readAzPimaPrecinctCommitteemen,
  readAzPinalPrecinctCommitteemen,
  readAzYumaPrecinctCommitteemen,
} from '../../../sources/state-local-rosters/az-precinct-committeemen.ts';
import {
  AZ_MARICOPA_JUSTICES,
  readAzMaricopaJustices,
} from '../../../sources/state-local-rosters/az-maricopa-justices.ts';
import {
  AZ_MARICOPA_SCHOOL_BOARDS,
  readAzMaricopaSchoolBoards,
} from '../../../sources/state-local-rosters/az-maricopa-school-boards.ts';
import {
  AZ_MARICOPA_NEWLY_ELECTED_BOARDS,
  readAzMaricopaNewlyElectedBoards,
} from '../../../sources/state-local-rosters/az-maricopa-newly-elected-boards.ts';
import {
  AZ_MOHAVE_SCHOOL_BOARDS,
  readAzMohaveSchoolBoards,
} from '../../../sources/state-local-rosters/az-mohave-school-boards.ts';
import {
  AZ_GILA_SCHOOL_BOARDS,
  readAzGilaSchoolBoards,
} from '../../../sources/state-local-rosters/az-gila-school-boards.ts';
import {
  AZ_GREENLEE_SCHOOL_BOARDS,
  readAzGreenleeSchoolBoards,
} from '../../../sources/state-local-rosters/az-greenlee-school-boards.ts';
import {
  AZ_YUMA_SCHOOL_BOARDS,
  readAzYumaSchoolBoards,
} from '../../../sources/state-local-rosters/az-yuma-school-boards.ts';
import {
  AZ_LAPAZ_DISTRICT_BOARDS,
  readAzLapazDistrictBoards,
} from '../../../sources/state-local-rosters/az-lapaz-district-boards.ts';
import {
  AZ_UNOPPOSED_BOARDS,
  readAzUnopposedBoards,
} from '../../../sources/state-local-rosters/az-unopposed-boards.ts';
import {
  AZ_PRECINCT_OFFICERS,
  readAzPrecinctOfficers,
} from '../../../sources/state-local-rosters/az-precinct-officers.ts';
import {
  AZ_PIMA_SCHOOLS,
  readPimaSchoolBoards,
} from '../../../sources/state-local-rosters/az-pima-schools.ts';
import { NAVAJO_CHAPTERS_KEY, readNavajoChapters } from '../../../sources/navajo-chapters.ts';

export const READERS: readonly DirectoryReader[] = [
  [AZ_MARICOPA_SUPERVISORS.key, readMaricopaSupervisors],
  [AZ_TUCSON_COUNCIL.key, readTucsonCouncil],
  [AZ_CHANDLER_COUNCIL.key, readChandlerCouncil],
  [AZ_SCOTTSDALE_COUNCIL.key, readScottsdaleCouncil],
  [AZ_APPELLATE_JUDGES.key, readAzAppellateJudges],
  [AZ_MARICOPA_JUDGES.key, readAzMaricopaJudges],
  [AZ_ASA_SHERIFFS.key, readAzAsaSheriffs],
  [AZ_MESA_COUNCIL.key, readAzMesaCouncil],
  [AZ_AZLEAGUE_MUNICIPAL.key, readAzAzleagueMunicipal],
  [AZ_MARICOPA_JUSTICES.key, readAzMaricopaJustices],
  [AZ_MARICOPA_SCHOOL_BOARDS.key, readAzMaricopaSchoolBoards],
  [AZ_MARICOPA_NEWLY_ELECTED_BOARDS.key, (ctx) => readAzMaricopaNewlyElectedBoards(ctx)],
  [AZ_MOHAVE_SCHOOL_BOARDS.key, (ctx) => readAzMohaveSchoolBoards(ctx)],
  [AZ_GILA_SCHOOL_BOARDS.key, (ctx) => readAzGilaSchoolBoards(ctx)],
  [AZ_GREENLEE_SCHOOL_BOARDS.key, (ctx) => readAzGreenleeSchoolBoards(ctx)],
  [AZ_LAPAZ_DISTRICT_BOARDS.key, (ctx) => readAzLapazDistrictBoards(ctx)],
  [AZ_UNOPPOSED_BOARDS.key, (ctx) => readAzUnopposedBoards(ctx)],
  [AZ_PRECINCT_OFFICERS.key, (ctx) => readAzPrecinctOfficers(ctx)],
  [
    AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN.key,
    (ctx) => readEvPartyBatch19(ctx, 'az-cochise-republican-precinct-committeemen'),
  ],
  [AZ_MARICOPA_REPUBLICAN_LD_CHAIRS.key, (ctx) => readMaricopaRepublicanLdChairs(ctx)],
  [AZ_MARICOPA_PRECINCT_COMMITTEEMEN.key, readAzMaricopaPrecinctCommitteemen],
  [AZ_PIMA_PRECINCT_COMMITTEEMEN.key, readAzPimaPrecinctCommitteemen],
  [AZ_PINAL_PRECINCT_COMMITTEEMEN.key, readAzPinalPrecinctCommitteemen],
  [AZ_COCHISE_PRECINCT_COMMITTEEMEN.key, readAzCochisePrecinctCommitteemen],
  [AZ_YUMA_PRECINCT_COMMITTEEMEN.key, readAzYumaPrecinctCommitteemen],
  [AZ_GILA_PRECINCT_COMMITTEEMEN.key, readAzGilaPrecinctCommitteemen],
  [AZ_LA_PAZ_PRECINCT_COMMITTEEMEN.key, readAzLaPazPrecinctCommitteemen],
  [AZ_GREENLEE_PRECINCT_COMMITTEEMEN.key, readAzGreenleePrecinctCommitteemen],
  [NAVAJO_CHAPTERS_KEY, (ctx) => readNavajoChapters(ctx)],
  [AZ_PIMA_SCHOOLS.key, (ctx) => readPimaSchoolBoards(ctx)],
  [AZ_YUMA_SCHOOL_BOARDS.key, (ctx) => readAzYumaSchoolBoards(ctx)],
  ...countyLocalDirectoryReaders('AZ'),
];

export const GATED_READERS: readonly string[] = [
  AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN.key,
  AZ_MARICOPA_REPUBLICAN_LD_CHAIRS.key,
  AZ_MARICOPA_PRECINCT_COMMITTEEMEN.key,
  AZ_PIMA_PRECINCT_COMMITTEEMEN.key,
  AZ_PINAL_PRECINCT_COMMITTEEMEN.key,
  AZ_COCHISE_PRECINCT_COMMITTEEMEN.key,
  AZ_YUMA_PRECINCT_COMMITTEEMEN.key,
  AZ_GILA_PRECINCT_COMMITTEEMEN.key,
  AZ_LA_PAZ_PRECINCT_COMMITTEEMEN.key,
  AZ_GREENLEE_PRECINCT_COMMITTEEMEN.key,
];
