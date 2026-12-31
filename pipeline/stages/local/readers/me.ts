import type { DirectoryReader } from './types.ts';
import {
  NE_UNION_SCHOOL_BOARDS_ME,
  readNeUnionSchoolBoards,
} from '../../../sources/state-local-rosters/ne-union-school-boards.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  ME_MPA_DISTRICT_ATTORNEYS,
  readMeMpaDistrictAttorneys,
} from '../../../sources/state-local-rosters/me-mpa-district-attorneys.ts';
import {
  ME_MACD_CONSERVATION_WEBSITES,
  readMeMacdConservationWebsites,
} from '../../../sources/state-local-rosters/me-macd-conservation-websites.ts';
import {
  ME_MRDA_DEEDS_WEBSITES,
  readMeMrdaDeedsWebsites,
} from '../../../sources/state-local-rosters/me-mrda-deeds-websites.ts';
import {
  ME_MCCA_COUNTY_OFFICIALS,
  readMeMccaCountyOfficials,
} from '../../../sources/state-local-rosters/me-mcca-county-officials.ts';
import {
  ME_DEMOCRATIC_STATE_COMMITTEE,
  readMeDemocraticStateCommittee,
} from '../../../sources/state-local-rosters/me-party-batch1.ts';
import {
  ME_BIDDEFORD_WARDS,
  readMeBiddefordWards,
} from '../../../sources/state-local-rosters/me-ma-ward-and-early-papers.ts';
import {
  ME_SHARED_MUNICIPAL_REGIONAL_BOARDS,
  readMeSharedMunicipalRegionalBoards,
} from '../../../sources/state-local-rosters/me.ts';
import {
  ME_SOUTH_PORTLAND_WARDS,
  readMeSouthPortlandWards,
} from '../../../sources/state-local-rosters/me-ward-officials.ts';
import {
  ME_TOWN_REPORTS,
  readMeTownReports,
} from '../../../sources/state-local-rosters/new-england-town-reports.ts';

export const READERS: readonly DirectoryReader[] = [
  [ME_MCCA_COUNTY_OFFICIALS.key, readMeMccaCountyOfficials],
  [ME_MPA_DISTRICT_ATTORNEYS.key, readMeMpaDistrictAttorneys],
  [ME_MACD_CONSERVATION_WEBSITES.key, readMeMacdConservationWebsites],
  [ME_MRDA_DEEDS_WEBSITES.key, readMeMrdaDeedsWebsites],
  [ME_DEMOCRATIC_STATE_COMMITTEE.key, readMeDemocraticStateCommittee],
  [ME_TOWN_REPORTS.key, (ctx) => readMeTownReports(ctx)],
  [NE_UNION_SCHOOL_BOARDS_ME.key, (ctx) => readNeUnionSchoolBoards(ctx, 'ME')],
  [ME_SOUTH_PORTLAND_WARDS.key, (ctx) => readMeSouthPortlandWards(ctx)],
  civicPatchVerifiedReader('ME'),
  [ME_BIDDEFORD_WARDS.key, (ctx) => readMeBiddefordWards(ctx)],
  [ME_SHARED_MUNICIPAL_REGIONAL_BOARDS.key, (ctx) => readMeSharedMunicipalRegionalBoards(ctx)],
];

export const GATED_READERS: readonly string[] = [];

export {
  isWeekendIsoDate,
  ME_EARLY_TOWN_FILING_TARGETS,
  parseMeEarlyTownFilingNotice,
} from './me-early-filings.ts';
export type {
  MeEarlyTownFilingNotice,
  MeFilingOpeningMode,
  MeTownOpening,
} from './me-early-filings.ts';
