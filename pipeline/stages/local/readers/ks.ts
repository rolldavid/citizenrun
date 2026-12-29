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
  KS_IKE_LAB_COUNTY_OFFICERS,
  readKsIkeLabCountyOfficers,
} from '../../../sources/state-local-rosters/ks-ike-lab-county-officers.ts';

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
  [KS_KSDE_SCHOOL_BOARDS.key, (ctx) => readKansasKsdeSchoolBoards(ctx)],
  [KS_EVEN_YEAR_CITIES_SOURCE.key, (ctx) => readKsEvenYearCities(ctx)],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'KS')],
  [KS_IKE_LAB_COUNTY_OFFICERS.key, (ctx) => readKsIkeLabCountyOfficers(ctx)],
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
];
