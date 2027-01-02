import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  WY_COUNTY_CLERKS,
  readWyomingCountyClerks,
} from '../../../sources/state-local-rosters/wy-clerks.ts';
import {
  WY_PARK_PRECINCT_COMMITTEE,
  readWyParkPrecinctCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch21.ts';
import {
  WY_SWEETWATER_PRECINCT_COMMITTEE,
  readWySweetwaterPrecinctCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch23.ts';
import {
  WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE,
  readWyLaramieRepublicanPrecinctCommittee,
  WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE,
  readWyLaramieDemocraticPrecinctCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch20.ts';
import {
  WY_CAMPBELL_PRECINCT_COMMITTEE,
  readWyCampbellPrecinctCommittee,
  WY_CARBON_PRECINCT_COMMITTEE,
  readWyCarbonPrecinctCommittee,
  WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE,
  readWyTetonDemocraticPrecinctCommittee,
  WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE,
  readWyTetonRepublicanPrecinctCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch22-west.ts';
import {
  WY_WAM_MUNICIPAL,
  readWyWamMunicipal,
} from '../../../sources/state-local-rosters/wy-wam-municipal.ts';
import { WY_JUDGES, readWyJudges } from '../../../sources/state-local-rosters/wy-judges.ts';
import {
  WY_CONSERVATION_WEBSITES,
  readWyConservationWebsites,
} from '../../../sources/state-local-rosters/wy-conservation-websites.ts';
import {
  WY_WATER_REGISTER,
  loadWaterRegisterTargets,
  readWaterRegisterState,
} from '../../../sources/state-local-rosters/water-register.ts';
import {
  WY_ALBANY_PRECINCT_COMMITTEE,
  WY_FREMONT_PRECINCT_COMMITTEE,
  WY_HOT_SPRINGS_PRECINCT_COMMITTEE,
  WY_WASHAKIE_PRECINCT_COMMITTEE,
  WY_WESTON_PRECINCT_COMMITTEE,
  readWyAlbanyPrecinctCommittee,
  readWyFremontPrecinctCommittee,
  readWyHotSpringsPrecinctCommittee,
  readWyWashakiePrecinctCommittee,
  readWyWestonPrecinctCommittee,
} from '../../../sources/state-local-rosters/wy-scanned-primary-party.ts';
import {
  WY_WSBA_TRUSTEES,
  readWyWsbaTrustees,
} from '../../../sources/state-local-rosters/wy-wsba-trustees.ts';
import {
  WY_SCHOOL_DISTRICTS,
  readWySchoolDistricts,
} from '../../../sources/state-local-rosters/wy-school-districts.ts';

export const READERS: readonly DirectoryReader[] = [
  [WY_COUNTY_CLERKS.key, (ctx) => readWyomingCountyClerks(ctx)],
  [WY_JUDGES.key, readWyJudges],
  [WY_CONSERVATION_WEBSITES.key, readWyConservationWebsites],
  [WY_WAM_MUNICIPAL.key, (ctx) => readWyWamMunicipal(ctx)],
  [
    WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE.key,
    (ctx) => readWyLaramieRepublicanPrecinctCommittee(ctx),
  ],
  [
    WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE.key,
    (ctx) => readWyLaramieDemocraticPrecinctCommittee(ctx),
  ],
  [WY_PARK_PRECINCT_COMMITTEE.key, (ctx) => readWyParkPrecinctCommittee(ctx)],
  [WY_CAMPBELL_PRECINCT_COMMITTEE.key, (ctx) => readWyCampbellPrecinctCommittee(ctx)],
  [WY_CARBON_PRECINCT_COMMITTEE.key, (ctx) => readWyCarbonPrecinctCommittee(ctx)],
  [
    WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE.key,
    (ctx) => readWyTetonDemocraticPrecinctCommittee(ctx),
  ],
  [
    WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE.key,
    (ctx) => readWyTetonRepublicanPrecinctCommittee(ctx),
  ],
  [WY_SWEETWATER_PRECINCT_COMMITTEE.key, (ctx) => readWySweetwaterPrecinctCommittee(ctx)],
  [
    WY_WATER_REGISTER.key,
    (ctx) => readWaterRegisterState(ctx, 'WY', { targets: loadWaterRegisterTargets('WY') }),
  ],
  [WY_ALBANY_PRECINCT_COMMITTEE.key, (ctx) => readWyAlbanyPrecinctCommittee(ctx)],
  [WY_FREMONT_PRECINCT_COMMITTEE.key, (ctx) => readWyFremontPrecinctCommittee(ctx)],
  [WY_WASHAKIE_PRECINCT_COMMITTEE.key, (ctx) => readWyWashakiePrecinctCommittee(ctx)],
  [WY_HOT_SPRINGS_PRECINCT_COMMITTEE.key, (ctx) => readWyHotSpringsPrecinctCommittee(ctx)],
  [WY_WESTON_PRECINCT_COMMITTEE.key, (ctx) => readWyWestonPrecinctCommittee(ctx)],
  [WY_WSBA_TRUSTEES.key, (ctx) => readWyWsbaTrustees(ctx)],
  [WY_SCHOOL_DISTRICTS.key, (ctx) => readWySchoolDistricts(ctx)],
  ...countyLocalDirectoryReaders('WY'),
];

export const GATED_READERS: readonly string[] = [
  WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE.key,
  WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE.key,
  WY_PARK_PRECINCT_COMMITTEE.key,
  WY_CAMPBELL_PRECINCT_COMMITTEE.key,
  WY_CARBON_PRECINCT_COMMITTEE.key,
  WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE.key,
  WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE.key,
  WY_SWEETWATER_PRECINCT_COMMITTEE.key,
  WY_ALBANY_PRECINCT_COMMITTEE.key,
  WY_FREMONT_PRECINCT_COMMITTEE.key,
  WY_WASHAKIE_PRECINCT_COMMITTEE.key,
  WY_HOT_SPRINGS_PRECINCT_COMMITTEE.key,
  WY_WESTON_PRECINCT_COMMITTEE.key,
];
