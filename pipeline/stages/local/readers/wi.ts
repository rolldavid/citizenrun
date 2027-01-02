import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  WI_CIRCUIT_CLERKS,
  readWisconsinCircuitClerks,
} from '../../../sources/state-local-rosters/wi-circuit.ts';
import {
  WI_COUNTY_OFFICERS,
  readWisconsinCountyOfficers,
} from '../../../sources/state-local-rosters/wi-county.ts';
import { wiTownBooks, readWiTownBoards } from '../../../sources/state-local-rosters/wi-towns.ts';
import {
  WI_DOJ_SHERIFFS,
  readWiDojSheriffs,
} from '../../../sources/state-local-rosters/wi-doj-sheriffs.ts';
import { WI_JUDGES, readWiJudges } from '../../../sources/state-local-rosters/wi-judges.ts';
import { WI_BATCH23_READERS } from '../../../sources/state-local-rosters/wi-mi-il-officials-batch23.ts';
import {
  WI_MADISON_COUNCIL,
  readMadisonCouncil,
} from '../../../sources/state-local-rosters/wi-madison-council.ts';
import {
  WI_MILWAUKEE_COUNCIL,
  readMilwaukeeCouncil,
} from '../../../sources/state-local-rosters/wi-milwaukee-council.ts';
import {
  WI_DANE_SUPERVISORS,
  readWiDaneSupervisors,
} from '../../../sources/state-local-rosters/wi-dane-supervisors.ts';
import {
  WI_VILAS_TOWNS,
  readWiVilasTowns,
} from '../../../sources/state-local-rosters/plains-greatlakes-townships.ts';
import {
  WI_REPUBLICAN_EXECUTIVE_COMMITTEE,
  readStatePartyBatch19,
  WI_DEMOCRATIC_OFFICERS,
  WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  WI_WCCA_CLERKS,
  readWiWccaClerks,
} from '../../../sources/state-local-rosters/wi-wcca-clerks.ts';
import {
  WI_CIRCUIT_CLERKS_PDF,
  readWiCircuitClerksPdf,
} from '../../../sources/state-local-rosters/wi-circuit-pdf.ts';
import {
  WI_WCMEA_CORONERS,
  readWiWcmeaCoroners,
} from '../../../sources/state-local-rosters/wi-wcmea-coroners.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../../../sources/state-local-rosters/county-office-pages.ts';
import {
  WI_APPEALS_JUDGES,
  readWiAppealsJudges,
} from '../../../sources/state-local-rosters/wi-appeals-judges.ts';
import {
  WI_CESA4_SCHOOL_DIRECTORY,
  readWiCesa4SchoolDirectory,
} from '../../../sources/state-local-rosters/wi-cesa4-schools.ts';
import {
  WI_FOREST_SUPERVISORS,
  readWiForestSupervisors,
} from '../../../sources/state-local-rosters/wi-forest-supervisors.ts';
import {
  WI_FLORENCE_TOWN_PAGES,
  readWiFlorenceTownPages,
} from '../../../sources/state-local-rosters/wi-local-board-pages.ts';
import {
  WI_MUNICIPAL_JUDGES,
  readWiMunicipalJudges,
} from '../../../sources/state-local-rosters/wi-municipal-judges.ts';
import { WI_WEC_CLERKS, readWisconsinClerks } from '../../../sources/state-local-rosters/wi.ts';
import {
  WI_TYPE_A_SPRING_NOTICES,
  readWiSpringNotices,
} from '../../../sources/state-local-rosters/wi-spring-notices.ts';
import {
  WI_CESA_SCHOOL_BOARDS,
  readWiCesaSchoolBoards,
} from '../../../sources/state-local-rosters/wi-cesa-school-boards.ts';
import {
  WI_WRDA_REGISTERS,
  readWiWrdaRegisters,
} from '../../../sources/state-local-rosters/wi-wrda-registers.ts';
import { WI_TOWN_CAUCUS_KEY, readWiTownCaucus } from '../../../sources/wi-town-caucus.ts';
import {
  WI_LAKE_DISTRICTS,
  loadWiLakeDistrictTargets,
  readWiLakeDistricts,
} from '../../../sources/state-local-rosters/wi-lakes.ts';
import {
  WI_PSC_UTILITY_REPORTS,
  readWiPscUtilityReports,
} from '../../../sources/state-local-rosters/wi-psc-utility-reports.ts';

export const READERS: readonly DirectoryReader[] = [
  [WI_WEC_CLERKS.key, (ctx) => readWisconsinClerks(ctx)],
  [WI_CIRCUIT_CLERKS.key, readWisconsinCircuitClerks],
  [WI_CIRCUIT_CLERKS_PDF.key, (ctx) => readWiCircuitClerksPdf(ctx).then((r) => r.read)],
  [WI_WCMEA_CORONERS.key, (ctx) => readWiWcmeaCoroners(ctx).then((r) => r.read)],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'WI')],
  [WI_COUNTY_OFFICERS.key, (ctx) => readWisconsinCountyOfficers(ctx)],
  [WI_DOJ_SHERIFFS.key, readWiDojSheriffs],
  [WI_JUDGES.key, readWiJudges],
  [WI_MADISON_COUNCIL.key, readMadisonCouncil],
  [WI_MILWAUKEE_COUNCIL.key, readMilwaukeeCouncil],
  [WI_DANE_SUPERVISORS.key, readWiDaneSupervisors],
  [WI_FOREST_SUPERVISORS.key, readWiForestSupervisors],
  [WI_CESA4_SCHOOL_DIRECTORY.key, readWiCesa4SchoolDirectory],
  [WI_FLORENCE_TOWN_PAGES.key, readWiFlorenceTownPages],
  ...wiTownBooks.map((s): DirectoryReader => [s.key, (ctx) => readWiTownBoards(ctx, s)]),
  [WI_VILAS_TOWNS.key, readWiVilasTowns],
  [WI_WCCA_CLERKS.key, readWiWccaClerks],
  [WI_APPEALS_JUDGES.key, readWiAppealsJudges],
  [WI_MUNICIPAL_JUDGES.key, readWiMunicipalJudges],
  [
    WI_REPUBLICAN_EXECUTIVE_COMMITTEE.key,
    (ctx) => readStatePartyBatch19(ctx, 'wi-republican-executive-committee'),
  ],
  [WI_DEMOCRATIC_OFFICERS.key, (ctx) => readStatePartyBatch19(ctx, 'wi-democratic-officers')],
  [
    WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS.key,
    (ctx) => readStatePartyBatch19(ctx, 'wi-democratic-congressional-chairs'),
  ],
  ...WI_BATCH23_READERS,
  [WI_WRDA_REGISTERS.key, (ctx) => readWiWrdaRegisters(ctx)],
  [WI_TOWN_CAUCUS_KEY, (ctx) => readWiTownCaucus(ctx)],
  ...countyLocalDirectoryReaders('WI'),
  [WI_TYPE_A_SPRING_NOTICES.key, (ctx) => readWiSpringNotices(ctx)],
  [WI_CESA_SCHOOL_BOARDS.key, (ctx) => readWiCesaSchoolBoards(ctx)],
  [WI_LAKE_DISTRICTS.key, (ctx) => readWiLakeDistricts(ctx, loadWiLakeDistrictTargets())],
  [WI_PSC_UTILITY_REPORTS.key, (ctx) => readWiPscUtilityReports(ctx)],
];

export const GATED_READERS: readonly string[] = [
  WI_CIRCUIT_CLERKS.key,
  WI_COUNTY_OFFICERS.key,
  ...wiTownBooks.map((s) => s.key),
  WI_REPUBLICAN_EXECUTIVE_COMMITTEE.key,
  WI_DEMOCRATIC_OFFICERS.key,
  WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS.key,
];
