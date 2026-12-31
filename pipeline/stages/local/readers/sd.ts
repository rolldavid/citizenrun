import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  SD_SUPREME_COURT,
  readSdSupremeCourt,
} from '../../../sources/state-local-rosters/sd-supreme-court.ts';
import {
  SD_SCHOOL_WEBSITES,
  readSdSchoolWebsites,
} from '../../../sources/state-local-rosters/sd-school-websites.ts';
import { SD_MANUAL, readSouthDakotaManual } from '../../../sources/state-local-rosters/sd.ts';
import { SD_JUDGES, readSdJudges } from '../../../sources/state-local-rosters/sd-judges.ts';
import {
  SD_BROOKINGS_TOWNSHIPS,
  readSdBrookingsTownships,
} from '../../../sources/state-local-rosters/plains-greatlakes-townships.ts';
import {
  SD_SDSA_SHERIFFS,
  readSdSdsaSheriffs,
} from '../../../sources/state-local-rosters/sd-sdsa-sheriffs.ts';
import {
  SD_SDSAA_STATES_ATTORNEYS,
  readSdSdsaaStatesAttorneys,
} from '../../../sources/state-local-rosters/sd-sdsaa-states-attorneys.ts';
import {
  SD_DANR_CONSERVATION,
  readSdConservation,
} from '../../../sources/state-local-rosters/sd-conservation.ts';
import {
  SD_DEMOCRATIC_COUNTY_OFFICERS,
  readSdDemocraticCountyOfficers,
} from '../../../sources/state-local-rosters/sd-party-batch1.ts';
import {
  SD_SOS_AUDITORS,
  SD_SOS_REGISTERS_OF_DEEDS,
  readSdSosAuditors,
  readSdSosRegistersOfDeeds,
} from '../../../sources/state-local-rosters/sd-sos-county-officers.ts';
import {
  SD_PUBLIC_NOTICE_MINUTES,
  SD_VACANCY_NOTICES,
  readSdPublicNoticeMinutes,
  readSdVacancyNotices,
} from '../../../sources/state-local-rosters/sd-vacancy-notices.ts';
import {
  SD_CHARLES_MIX_TOWNSHIPS,
  readSdCharlesMixTownships,
} from '../../../sources/state-local-rosters/small-public-rosters.ts';
import {
  SD_TRIPP_TOWNSHIP_BOND_MINUTES,
  readSdTrippTownshipBondMinutes,
} from '../../../sources/state-local-rosters/sd-tripp-bond-minutes.ts';
import {
  SD_CLARK_COUNTY_COURIER_MINUTES,
  SD_GRANT_COUNTY_REVIEW_MINUTES,
  readSdClarkCountyCourierMinutes,
  readSdGrantCountyReviewMinutes,
} from '../../../sources/state-local-rosters/sd-weekly-minutes.ts';
import {
  SD_CHARLES_MIX_TOWNSHIPS,
  readSdCharlesMixTownships,
} from '../../../sources/state-local-rosters/dakota-township-routing.ts';

export const READERS: readonly DirectoryReader[] = [
  [SD_MANUAL.key, (ctx) => readSouthDakotaManual(ctx)],
  [SD_DANR_CONSERVATION.key, (ctx) => readSdConservation(ctx)],
  [SD_JUDGES.key, readSdJudges],
  [SD_SUPREME_COURT.key, readSdSupremeCourt],
  [SD_SCHOOL_WEBSITES.key, (ctx) => readSdSchoolWebsites(ctx)],
  [SD_BROOKINGS_TOWNSHIPS.key, readSdBrookingsTownships],
  [SD_DEMOCRATIC_COUNTY_OFFICERS.key, readSdDemocraticCountyOfficers],
  [SD_SDSA_SHERIFFS.key, readSdSdsaSheriffs],
  [SD_SDSAA_STATES_ATTORNEYS.key, readSdSdsaaStatesAttorneys],
  [SD_SOS_AUDITORS.key, (ctx) => readSdSosAuditors(ctx)],
  [SD_SOS_REGISTERS_OF_DEEDS.key, (ctx) => readSdSosRegistersOfDeeds(ctx)],
  ...countyLocalDirectoryReaders('SD'),
  [SD_TRIPP_TOWNSHIP_BOND_MINUTES.key, readSdTrippTownshipBondMinutes],
  [SD_VACANCY_NOTICES.key, (ctx) => readSdVacancyNotices(ctx)],
  [SD_GRANT_COUNTY_REVIEW_MINUTES.key, (ctx) => readSdGrantCountyReviewMinutes(ctx)],
  [SD_CLARK_COUNTY_COURIER_MINUTES.key, (ctx) => readSdClarkCountyCourierMinutes(ctx)],
  [SD_PUBLIC_NOTICE_MINUTES.key, (ctx) => readSdPublicNoticeMinutes(ctx)],
  [SD_CHARLES_MIX_TOWNSHIPS.key, (ctx) => readSdCharlesMixTownships(ctx)],
];

export const GATED_READERS: readonly string[] = [SD_MANUAL.key];
