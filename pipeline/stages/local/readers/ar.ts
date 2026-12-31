import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { AR_CIRCUITS, readCircuitJudges } from '../../../sources/state-local-rosters/ar-courts.ts';
import { arCounties, readArkansas } from '../../../sources/state-local-rosters/ar.ts';
import {
  AR_SCHOOL_WEBSITES,
  readArSchoolWebsites,
} from '../../../sources/state-local-rosters/ar-school-websites.ts';
import {
  AR_AAC_COUNTY_OFFICERS,
  readArAacCountyOfficers,
} from '../../../sources/state-local-rosters/ar-aac-county-officers.ts';
import {
  AR_DISTRICT_JUDGES,
  readArDistrictJudges,
} from '../../../sources/state-local-rosters/ar-district-judges.ts';
import {
  AR_ADE_SCHOOL_BOARDS,
  readArAdeSchoolBoards,
} from '../../../sources/state-local-rosters/ar-ade-school-boards.ts';
import {
  AR_APPELLATE_JUDGES,
  readArAppellateJudges,
} from '../../../sources/state-local-rosters/ar-appellate-judges.ts';
import {
  AR_ARACD_MEETINGS,
  readArArcdMeetings,
} from '../../../sources/state-local-rosters/ar-aracd-meetings.ts';
import {
  AR_DEMOCRATIC_EXECUTIVE_COMMITTEE,
  readStatePartyBatch19,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  AR_COUNTY_UNOPPOSED_NOTICES,
  readArCountyUnopposedNotices,
} from '../../../sources/state-local-rosters/ar-open-filings.ts';
import {
  AR_LOCAL_SITES,
  readArLocalSites,
} from '../../../sources/state-local-rosters/ar-local-sites.ts';
import {
  AR_ARML_MUNICIPAL,
  readArArmlMunicipal,
} from '../../../sources/state-local-rosters/ar-arml-municipal.ts';

export const READERS: readonly DirectoryReader[] = [
  [AR_CIRCUITS.key, readCircuitJudges],
  [AR_APPELLATE_JUDGES.key, readArAppellateJudges],
  ...arCounties.map((s): DirectoryReader => [s.key, (ctx) => readArkansas(ctx, s)]),
  [AR_SCHOOL_WEBSITES.key, (ctx) => readArSchoolWebsites(ctx)],
  [AR_ARACD_MEETINGS.key, readArArcdMeetings],
  [AR_AAC_COUNTY_OFFICERS.key, (ctx) => readArAacCountyOfficers(ctx)],
  [AR_DISTRICT_JUDGES.key, (ctx) => readArDistrictJudges(ctx)],
  [AR_ADE_SCHOOL_BOARDS.key, (ctx) => readArAdeSchoolBoards(ctx)],
  [
    AR_DEMOCRATIC_EXECUTIVE_COMMITTEE.key,
    (ctx) => readStatePartyBatch19(ctx, 'ar-democratic-executive-committee'),
  ],
  [AR_COUNTY_UNOPPOSED_NOTICES.key, readArCountyUnopposedNotices],
  [AR_ARML_MUNICIPAL.key, (ctx) => readArArmlMunicipal(ctx)],
  ...countyLocalDirectoryReaders('AR'),
  [AR_LOCAL_SITES.key, (ctx) => readArLocalSites(ctx)],
];

export const GATED_READERS: readonly string[] = [
  AR_CIRCUITS.key,
  ...arCounties.map((s) => s.key),
  AR_DEMOCRATIC_EXECUTIVE_COMMITTEE.key,
];
