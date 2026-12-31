import {
  KS_BUDGET_FILES,
  readKsBudgetFiles,
} from '../../../sources/state-local-rosters/ks-budget-files.ts';
import {
  KS_SALINE_ARCGIS_OFFICIALS,
  readKsSalineArcgisOfficials,
} from '../../../sources/state-local-rosters/ks-saline-arcgis-officials.ts';
import {
  KS_KCDAA_ATTORNEYS,
  readKsKcdaaAttorneys,
} from '../../../sources/state-local-rosters/wild-apricot-county-rosters.ts';
import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { ksTownships, readKsTownships } from '../../../sources/state-local-rosters/ks-townships.ts';
import {
  KS_BALLOT_NOTICES,
  readKsBallotNotices,
} from '../../../sources/state-local-rosters/ks-ballot-notices.ts';
import {
  KS_CLEARWATER_CEMETERY,
  readKsClearwaterCemetery,
} from '../../../sources/state-local-rosters/ks-clearwater-cemetery.ts';
import {
  KS_COUNTY_CLERKS,
  readKansasCountyClerks,
} from '../../../sources/state-local-rosters/ks-clerks.ts';
import {
  KS_SALINE_PRECINCT_COMMITTEE,
  readKsSalinePrecinctCommittee,
  KS_JEFFERSON_PRECINCT_COMMITTEE,
  readKsJeffersonPrecinctCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch20.ts';
import {
  KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE,
  readKsCowleyDemocraticPrecinctCommittee,
  KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE,
  readKsCowleyRepublicanPrecinctCommittee,
  KS_CRAWFORD_PRECINCT_COMMITTEE,
  readKsCrawfordPrecinctCommittee,
  KS_FRANKLIN_PRECINCT_COMMITTEE,
  readKsFranklinPrecinctCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch22-west.ts';
import {
  KS_KSDE_SCHOOL_BOARDS,
  readKansasKsdeSchoolBoards,
} from '../../../sources/state-local-rosters/ks-ksde-schools.ts';
import {
  KS_EVEN_YEAR_CITIES_SOURCE,
  readKsEvenYearCities,
} from '../../../sources/state-local-rosters/ks-even-year-cities.ts';
import {
  KS_TOWNSHIP_CLERKS_2026,
  readKs2026TownshipClerks,
} from '../../../sources/state-local-rosters/ks-township-clerks-2026.ts';
import {
  KS_KSA_SHERIFFS,
  readKsKsaSheriffs,
} from '../../../sources/state-local-rosters/ks-ksa-sheriffs.ts';
import {
  KS_JOHNSON_PRECINCT_COMMITTEE,
  readKsJohnsonPrecinctCommittee,
  KS_SEDGWICK_PRECINCT_COMMITTEE,
  readKsSedgwickPrecinctCommittee,
} from '../../../sources/state-local-rosters/ks-or-primary-party-batch19.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../../../sources/state-local-rosters/county-office-pages.ts';
import {
  KS_KRODA_REGISTERS_OF_DEEDS,
  readKsKrodaRegistersOfDeeds,
} from '../../../sources/state-local-rosters/ks-kroda-registers-of-deeds.ts';
import {
  KS_WYANDOTTE_PRECINCT_COMMITTEE,
  readWyandotteCommittee,
} from '../../../sources/state-local-rosters/ks-party-batch1.ts';
import {
  KS_IKELAB_PRECINCT_COMMITTEE,
  readKsIkeLabPrecinctCommittee,
} from '../../../sources/state-local-rosters/ks-ikelab-party.ts';
import {
  KS_IKE_LAB_COUNTY_OFFICERS,
  readKsIkeLabCountyOfficers,
} from '../../../sources/state-local-rosters/ks-ike-lab-county-officers.ts';
import {
  KS_DOUGLAS_PRECINCT_COMMITTEE,
  readKsDouglasPrecinctCommittee,
  KS_LEAVENWORTH_PRECINCT_COMMITTEE,
  readKsLeavenworthPrecinctCommittee,
  KS_BUTLER_PRECINCT_COMMITTEE,
  readKsButlerPrecinctCommittee,
  KS_ANDERSON_PRECINCT_COMMITTEE,
  readKsAndersonPrecinctCommittee,
} from '../../../sources/state-local-rosters/ks-party-lvt.ts';
import {
  KS_LYON_PRECINCT_COMMITTEE,
  readKsLyonPrecinctCommittee,
  KS_PAWNEE_PRECINCT_COMMITTEE,
  readKsPawneePrecinctCommittee,
  KS_GEARY_PRECINCT_COMMITTEE,
  readKsGearyPrecinctCommittee,
  KS_SEWARD_PRECINCT_COMMITTEE,
  readKsSewardPrecinctCommittee,
  KS_WABAUNSEE_PRECINCT_COMMITTEE,
  readKsWabaunseePrecinctCommittee,
  KS_RICE_PRECINCT_COMMITTEE,
  readKsRicePrecinctCommittee,
  KS_CLOUD_PRECINCT_COMMITTEE,
  readKsCloudPrecinctCommittee,
} from '../../../sources/state-local-rosters/ks-party-results-batch24.ts';
import {
  KS_SHAWNEE_PRECINCT_COMMITTEE,
  readKsShawneePrecinctCommittee,
  KS_HARVEY_PRECINCT_COMMITTEE,
  readKsHarveyPrecinctCommittee,
  KS_SUMNER_PRECINCT_COMMITTEE,
  readKsSumnerPrecinctCommittee,
  KS_FORD_PRECINCT_COMMITTEE,
  readKsFordPrecinctCommittee,
  KS_MCPHERSON_PRECINCT_COMMITTEE,
  readKsMcPhersonPrecinctCommittee,
  KS_RILEY_PRECINCT_COMMITTEE,
  readKsRileyPrecinctCommittee,
  KS_ATCHISON_PRECINCT_COMMITTEE,
  readKsAtchisonPrecinctCommittee,
  KS_THOMAS_PRECINCT_COMMITTEE,
  readKsThomasPrecinctCommittee,
  KS_CHASE_PRECINCT_COMMITTEE,
  readKsChasePrecinctCommittee,
  KS_STEVENS_PRECINCT_COMMITTEE,
  readKsStevensPrecinctCommittee,
  KS_DEMOCRATIC_COUNTY_CHAIRS,
  readKsDemocraticCountyChairs,
} from '../../../sources/state-local-rosters/ks-party-rosters.ts';
import {
  KS_RILEY_TOWNSHIP_RESULTS,
  readKsRileyTownshipResults,
} from '../../../sources/state-local-rosters/midwest-township-reconcile.ts';

export const READERS: readonly DirectoryReader[] = [
  ...ksTownships.map((s): DirectoryReader => [s.key, (ctx) => readKsTownships(ctx, s)]),
  [KS_BALLOT_NOTICES.key, (ctx) => readKsBallotNotices(ctx)],
  [KS_CLEARWATER_CEMETERY.key, (ctx) => readKsClearwaterCemetery(ctx)],
  [KS_COUNTY_CLERKS.key, (ctx) => readKansasCountyClerks(ctx)],
  [KS_KRODA_REGISTERS_OF_DEEDS.key, readKsKrodaRegistersOfDeeds],
  [KS_KSA_SHERIFFS.key, readKsKsaSheriffs],
  [KS_WYANDOTTE_PRECINCT_COMMITTEE.key, readWyandotteCommittee],
  [KS_JOHNSON_PRECINCT_COMMITTEE.key, readKsJohnsonPrecinctCommittee],
  [KS_SEDGWICK_PRECINCT_COMMITTEE.key, readKsSedgwickPrecinctCommittee],
  [KS_SALINE_PRECINCT_COMMITTEE.key, (ctx) => readKsSalinePrecinctCommittee(ctx)],
  [KS_JEFFERSON_PRECINCT_COMMITTEE.key, (ctx) => readKsJeffersonPrecinctCommittee(ctx)],
  [
    KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE.key,
    (ctx) => readKsCowleyDemocraticPrecinctCommittee(ctx),
  ],
  [
    KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE.key,
    (ctx) => readKsCowleyRepublicanPrecinctCommittee(ctx),
  ],
  [KS_CRAWFORD_PRECINCT_COMMITTEE.key, (ctx) => readKsCrawfordPrecinctCommittee(ctx)],
  [KS_FRANKLIN_PRECINCT_COMMITTEE.key, (ctx) => readKsFranklinPrecinctCommittee(ctx)],
  [KS_DOUGLAS_PRECINCT_COMMITTEE.key, (ctx) => readKsDouglasPrecinctCommittee(ctx)],
  [KS_LEAVENWORTH_PRECINCT_COMMITTEE.key, (ctx) => readKsLeavenworthPrecinctCommittee(ctx)],
  [KS_BUTLER_PRECINCT_COMMITTEE.key, (ctx) => readKsButlerPrecinctCommittee(ctx)],
  [KS_ANDERSON_PRECINCT_COMMITTEE.key, (ctx) => readKsAndersonPrecinctCommittee(ctx)],
  [KS_LYON_PRECINCT_COMMITTEE.key, (ctx) => readKsLyonPrecinctCommittee(ctx)],
  [KS_PAWNEE_PRECINCT_COMMITTEE.key, (ctx) => readKsPawneePrecinctCommittee(ctx)],
  [KS_GEARY_PRECINCT_COMMITTEE.key, (ctx) => readKsGearyPrecinctCommittee(ctx)],
  [KS_SEWARD_PRECINCT_COMMITTEE.key, (ctx) => readKsSewardPrecinctCommittee(ctx)],
  [KS_WABAUNSEE_PRECINCT_COMMITTEE.key, (ctx) => readKsWabaunseePrecinctCommittee(ctx)],
  [KS_RICE_PRECINCT_COMMITTEE.key, (ctx) => readKsRicePrecinctCommittee(ctx)],
  [KS_CLOUD_PRECINCT_COMMITTEE.key, (ctx) => readKsCloudPrecinctCommittee(ctx)],
  [KS_SHAWNEE_PRECINCT_COMMITTEE.key, (ctx) => readKsShawneePrecinctCommittee(ctx)],
  [KS_HARVEY_PRECINCT_COMMITTEE.key, (ctx) => readKsHarveyPrecinctCommittee(ctx)],
  [KS_SUMNER_PRECINCT_COMMITTEE.key, (ctx) => readKsSumnerPrecinctCommittee(ctx)],
  [KS_FORD_PRECINCT_COMMITTEE.key, (ctx) => readKsFordPrecinctCommittee(ctx)],
  [KS_MCPHERSON_PRECINCT_COMMITTEE.key, (ctx) => readKsMcPhersonPrecinctCommittee(ctx)],
  [KS_RILEY_PRECINCT_COMMITTEE.key, (ctx) => readKsRileyPrecinctCommittee(ctx)],
  [KS_ATCHISON_PRECINCT_COMMITTEE.key, (ctx) => readKsAtchisonPrecinctCommittee(ctx)],
  [KS_THOMAS_PRECINCT_COMMITTEE.key, (ctx) => readKsThomasPrecinctCommittee(ctx)],
  [KS_CHASE_PRECINCT_COMMITTEE.key, (ctx) => readKsChasePrecinctCommittee(ctx)],
  [KS_STEVENS_PRECINCT_COMMITTEE.key, (ctx) => readKsStevensPrecinctCommittee(ctx)],
  [KS_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readKsDemocraticCountyChairs(ctx)],
  [KS_IKELAB_PRECINCT_COMMITTEE.key, (ctx) => readKsIkeLabPrecinctCommittee(ctx)],
  [KS_KSDE_SCHOOL_BOARDS.key, (ctx) => readKansasKsdeSchoolBoards(ctx)],
  [KS_EVEN_YEAR_CITIES_SOURCE.key, (ctx) => readKsEvenYearCities(ctx)],
  [KS_TOWNSHIP_CLERKS_2026.key, (ctx) => readKs2026TownshipClerks(ctx)],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'KS')],
  [KS_IKE_LAB_COUNTY_OFFICERS.key, (ctx) => readKsIkeLabCountyOfficers(ctx)],
  [KS_KCDAA_ATTORNEYS.key, (ctx) => readKsKcdaaAttorneys(ctx)],
  [KS_RILEY_TOWNSHIP_RESULTS.key, (ctx) => readKsRileyTownshipResults(ctx)],
  [KS_BUDGET_FILES.key, (ctx) => readKsBudgetFiles(ctx)],
  [KS_SALINE_ARCGIS_OFFICIALS.key, (ctx) => readKsSalineArcgisOfficials(ctx)],
  ...countyLocalDirectoryReaders('KS'),
];

export const GATED_READERS: readonly string[] = [
  ...ksTownships.map((s) => s.key),
  KS_BALLOT_NOTICES.key,
  KS_CLEARWATER_CEMETERY.key,
  KS_JOHNSON_PRECINCT_COMMITTEE.key,
  KS_SEDGWICK_PRECINCT_COMMITTEE.key,
  KS_SALINE_PRECINCT_COMMITTEE.key,
  KS_JEFFERSON_PRECINCT_COMMITTEE.key,
  KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE.key,
  KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE.key,
  KS_CRAWFORD_PRECINCT_COMMITTEE.key,
  KS_FRANKLIN_PRECINCT_COMMITTEE.key,
  KS_DOUGLAS_PRECINCT_COMMITTEE.key,
  KS_LEAVENWORTH_PRECINCT_COMMITTEE.key,
  KS_BUTLER_PRECINCT_COMMITTEE.key,
  KS_ANDERSON_PRECINCT_COMMITTEE.key,
  KS_LYON_PRECINCT_COMMITTEE.key,
  KS_PAWNEE_PRECINCT_COMMITTEE.key,
  KS_GEARY_PRECINCT_COMMITTEE.key,
  KS_SEWARD_PRECINCT_COMMITTEE.key,
  KS_WABAUNSEE_PRECINCT_COMMITTEE.key,
  KS_RICE_PRECINCT_COMMITTEE.key,
  KS_CLOUD_PRECINCT_COMMITTEE.key,
  KS_SHAWNEE_PRECINCT_COMMITTEE.key,
  KS_HARVEY_PRECINCT_COMMITTEE.key,
  KS_SUMNER_PRECINCT_COMMITTEE.key,
  KS_FORD_PRECINCT_COMMITTEE.key,
  KS_MCPHERSON_PRECINCT_COMMITTEE.key,
  KS_RILEY_PRECINCT_COMMITTEE.key,
  KS_ATCHISON_PRECINCT_COMMITTEE.key,
  KS_THOMAS_PRECINCT_COMMITTEE.key,
  KS_CHASE_PRECINCT_COMMITTEE.key,
  KS_STEVENS_PRECINCT_COMMITTEE.key,
  KS_DEMOCRATIC_COUNTY_CHAIRS.key,
  KS_IKELAB_PRECINCT_COMMITTEE.key,
];
