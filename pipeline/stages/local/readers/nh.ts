import type { DirectoryReader } from './types.ts';
import {
  NE_UNION_SCHOOL_BOARDS_NH,
  readNeUnionSchoolBoards,
} from '../../../sources/state-local-rosters/ne-union-school-boards.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  NH_DEMOCRATIC_OFFICERS,
  readNhDemocraticOfficers,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  NH_NHSA_SHERIFFS,
  readNhNhsaSheriffs,
} from '../../../sources/state-local-rosters/nh-nhsa-sheriffs.ts';
import {
  NH_NHDEEDS_REGISTERS,
  readNhNhdeedsRegisters,
} from '../../../sources/state-local-rosters/nh-nhdeeds-registers.ts';
import {
  NH_CONCORD_COUNCIL,
  readNhConcordCouncil,
} from '../../../sources/state-local-rosters/nh-concord-council.ts';
import {
  NH_SOS_COUNTY_ROSTER,
  readNhSosCountyRoster,
} from '../../../sources/state-local-rosters/nh-sos-county-roster.ts';
import {
  NH_SOS_REPUBLICAN_DELEGATES,
  readNhSosRepublicanDelegates,
} from '../../../sources/state-local-rosters/nh-sos-republican-delegates.ts';
import {
  NH_NHACD_CONSERVATION_WEBSITES,
  readNhNhacdConservationWebsites,
} from '../../../sources/state-local-rosters/nh-nhacd-conservation-websites.ts';
import {
  NH_TOWN_CANDIDATES,
  readNhTownCandidates,
} from '../../../sources/nh-vt-town-candidates.ts';
import {
  NH_TOWN_REPORTS,
  readNhTownReports,
} from '../../../sources/state-local-rosters/new-england-town-reports.ts';
export {
  NH_PAUSED_TOWNS,
  NH_PAUSED_TOWN_REASONS,
  buildNhSplitClerkCalendars,
  classifyNhTownRole,
  compareNhPersonNames,
  evaluateNhTownRosterRows,
  extractDocxParagraphsFromXml,
  isNhTownPaused,
  normalizeNhPersonOrder,
  normalizeNhTownName,
  parseNhExpiryYear,
  parseNhFloorElectionParagraphs,
  parseNhTownFilingNotice,
  parseNhWarrantDocxXml,
} from '../../../sources/state-local-rosters/nh-town-floor.ts';

export const READERS: readonly DirectoryReader[] = [
  [NH_NHACD_CONSERVATION_WEBSITES.key, readNhNhacdConservationWebsites],
  [NH_NHSA_SHERIFFS.key, readNhNhsaSheriffs],
  [NH_NHDEEDS_REGISTERS.key, readNhNhdeedsRegisters],
  [NH_CONCORD_COUNCIL.key, readNhConcordCouncil],
  [NH_DEMOCRATIC_OFFICERS.key, (ctx) => readNhDemocraticOfficers(ctx)],
  [NH_SOS_COUNTY_ROSTER.key, (ctx) => readNhSosCountyRoster(ctx)],
  [NH_TOWN_CANDIDATES.key, (ctx) => readNhTownCandidates(ctx)],
  [NH_TOWN_REPORTS.key, (ctx) => readNhTownReports(ctx)],
  [NE_UNION_SCHOOL_BOARDS_NH.key, (ctx) => readNeUnionSchoolBoards(ctx, 'NH')],
  civicPatchVerifiedReader('NH'),
  [NH_SOS_REPUBLICAN_DELEGATES.key, (ctx) => readNhSosRepublicanDelegates(ctx)],
];

export const GATED_READERS: readonly string[] = [
  NH_DEMOCRATIC_OFFICERS.key,
  NH_SOS_REPUBLICAN_DELEGATES.key,
];
