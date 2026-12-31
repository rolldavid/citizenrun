import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  MT_CARTER_SCHOOLS,
  MT_MISSOULA_SCHOOLS,
  readMtCarterSchools,
  readMtMissoulaSchools,
} from '../../../sources/state-local-rosters/mt-missoula-schools.ts';
import {
  MT_SUPREME_COURT,
  readMtSupremeCourt,
} from '../../../sources/state-local-rosters/mt-supreme-court.ts';
import {
  MT_DISTRICT_CLERKS,
  readMontanaDistrictClerks,
} from '../../../sources/state-local-rosters/mt-clerks.ts';
import {
  MT_OPI_TRUSTEES,
  readMtOpiTrustees,
} from '../../../sources/state-local-rosters/mt-opi-trustees.ts';
import {
  MT_LGS_REPORTS,
  readMtLgsReports,
} from '../../../sources/state-local-rosters/mt-lgs-reports.ts';
import {
  MT_CONSERVATION_SUPERVISORS,
  readMtConservationSupervisors,
} from '../../../sources/state-local-rosters/mt-conservation.ts';
import {
  MT_MACO_COUNTY_WEBSITES,
  readMtMacoCountyWebsites,
} from '../../../sources/state-local-rosters/mt-maco-county-websites.ts';
import {
  MT_DEMOCRATIC_COUNTY_OFFICERS,
  readMtDemocraticCountyOfficers,
} from '../../../sources/state-local-rosters/mt-party-batch1.ts';
import {
  MT_COUNTY_SCHOOL_FILINGS_KEY,
  readMtCountySchoolFilingsDirectory,
} from '../../../sources/mt-school-filings.ts';
import {
  MT_SILVER_BOW_PRECINCT_COMMITTEE,
  readMtSilverBowPrecinctCommittee,
} from '../../../sources/state-local-rosters/mt-silver-bow-party.ts';
import {
  MT_COUNTY_BOARDS_WAVE2,
  readMtCountyBoardsWave2,
} from '../../../sources/state-local-rosters/mt-county-boards-wave2.ts';
import {
  MT_CASCADE_CANCELLATIONS,
  readMtCascadeCancellations,
} from '../../../sources/state-local-rosters/declared-elected-cancellations.ts';
import {
  MT_ASPEN_LIBRARY_BOARDS,
  readMtAspenLibraryBoards,
} from '../../../sources/state-local-rosters/mt-aspen-library-boards.ts';
import {
  MT_CARBON_PRECINCT_COMMITTEE,
  MT_CASCADE_PRECINCT_COMMITTEE,
  MT_FERGUS_PRECINCT_COMMITTEE,
  MT_FLATHEAD_PRECINCT_COMMITTEE,
  MT_RAVALLI_PRECINCT_COMMITTEE,
  readMtCarbonPrecinctCommittee,
  readMtCascadePrecinctCommittee,
  readMtFergusPrecinctCommittee,
  readMtFlatheadPrecinctCommittee,
  readMtRavalliPrecinctCommittee,
} from '../../../sources/state-local-rosters/mt-precinct-committee.ts';

export const READERS: readonly DirectoryReader[] = [
  [MT_DISTRICT_CLERKS.key, (ctx) => readMontanaDistrictClerks(ctx)],
  [MT_SUPREME_COURT.key, readMtSupremeCourt],
  [MT_CONSERVATION_SUPERVISORS.key, readMtConservationSupervisors],
  [MT_MACO_COUNTY_WEBSITES.key, readMtMacoCountyWebsites],
  [MT_DEMOCRATIC_COUNTY_OFFICERS.key, readMtDemocraticCountyOfficers],
  [MT_OPI_TRUSTEES.key, (ctx) => readMtOpiTrustees(ctx)],
  [MT_LGS_REPORTS.key, (ctx) => readMtLgsReports(ctx)],
  [MT_MISSOULA_SCHOOLS.key, (ctx) => readMtMissoulaSchools(ctx)],
  [MT_CARTER_SCHOOLS.key, (ctx) => readMtCarterSchools(ctx)],
  [MT_SILVER_BOW_PRECINCT_COMMITTEE.key, (ctx) => readMtSilverBowPrecinctCommittee(ctx)],
  [MT_ASPEN_LIBRARY_BOARDS.key, (ctx) => readMtAspenLibraryBoards(ctx)],
  [MT_FLATHEAD_PRECINCT_COMMITTEE.key, (ctx) => readMtFlatheadPrecinctCommittee(ctx)],
  [MT_CASCADE_PRECINCT_COMMITTEE.key, (ctx) => readMtCascadePrecinctCommittee(ctx)],
  [MT_RAVALLI_PRECINCT_COMMITTEE.key, (ctx) => readMtRavalliPrecinctCommittee(ctx)],
  [MT_FERGUS_PRECINCT_COMMITTEE.key, (ctx) => readMtFergusPrecinctCommittee(ctx)],
  [MT_CARBON_PRECINCT_COMMITTEE.key, (ctx) => readMtCarbonPrecinctCommittee(ctx)],
  [MT_COUNTY_SCHOOL_FILINGS_KEY, (ctx) => readMtCountySchoolFilingsDirectory(ctx)],
  [MT_COUNTY_BOARDS_WAVE2.key, (ctx) => readMtCountyBoardsWave2(ctx)],
  ...countyLocalDirectoryReaders('MT'),
  [MT_CASCADE_CANCELLATIONS.key, (ctx) => readMtCascadeCancellations(ctx)],
];

export const GATED_READERS: readonly string[] = [
  MT_SILVER_BOW_PRECINCT_COMMITTEE.key,
  MT_FLATHEAD_PRECINCT_COMMITTEE.key,
  MT_CASCADE_PRECINCT_COMMITTEE.key,
  MT_RAVALLI_PRECINCT_COMMITTEE.key,
  MT_FERGUS_PRECINCT_COMMITTEE.key,
  MT_CARBON_PRECINCT_COMMITTEE.key,
];
