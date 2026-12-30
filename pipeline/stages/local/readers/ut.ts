import type { DirectoryReader } from './types.ts';
import {
  UT_COUNTY_WEBSITES,
  readUtahCountyWebsites,
} from '../../../sources/state-local-rosters/ut-websites.ts';
import { UT_JUDGES, readUtJudges } from '../../../sources/state-local-rosters/ut-judges.ts';
import {
  UT_SLCO_COUNCIL,
  readSlcoCouncil,
} from '../../../sources/state-local-rosters/ut-slco-council.ts';
import {
  UT_USBE_SCHOOL_WEBSITES,
  readUtUsbeSchoolWebsites,
} from '../../../sources/state-local-rosters/ut-usbe-school-websites.ts';
import {
  UT_USA_SHERIFFS,
  readUtUsaSheriffs,
} from '../../../sources/state-local-rosters/ut-usa-sheriffs.ts';
import {
  UT_UAC_COUNTY_DIRECTORY,
  readUtUacCountyDirectory,
} from '../../../sources/state-local-rosters/ut-uac-county-directory.ts';
import {
  UT_DEMOCRATIC_COUNTY_OFFICERS,
  readUtDemocraticCountyOfficers,
} from '../../../sources/state-local-rosters/ut-party-batch1.ts';
import {
  UT_PMN_MINUTES,
  readUtPmnMinutes,
} from '../../../sources/state-local-rosters/ut-pmn-minutes.ts';
import {
  UT_SCHOOL_COMMUNITY_COUNCILS,
  readUtSchoolCommunityCouncils,
} from '../../../sources/state-local-rosters/ut-school-councils.ts';
import {
  UT_UAC_COUNTIES,
  readUtUacCounties,
} from '../../../sources/state-local-rosters/ut-uac-counties.ts';

export const READERS: readonly DirectoryReader[] = [
  [UT_COUNTY_WEBSITES.key, (ctx) => readUtahCountyWebsites(ctx)],
  [UT_JUDGES.key, readUtJudges],
  [UT_SLCO_COUNCIL.key, readSlcoCouncil],
  [UT_USBE_SCHOOL_WEBSITES.key, readUtUsbeSchoolWebsites],
  [UT_DEMOCRATIC_COUNTY_OFFICERS.key, readUtDemocraticCountyOfficers],
  [UT_USA_SHERIFFS.key, readUtUsaSheriffs],
  [UT_PMN_MINUTES.key, (ctx) => readUtPmnMinutes(ctx)],
  [UT_SCHOOL_COMMUNITY_COUNCILS.key, (ctx) => readUtSchoolCommunityCouncils(ctx)],
  [UT_UAC_COUNTIES.key, (ctx) => readUtUacCounties(ctx)],
  [UT_UAC_COUNTY_DIRECTORY.key, readUtUacCountyDirectory],
];

export const GATED_READERS: readonly string[] = [];
