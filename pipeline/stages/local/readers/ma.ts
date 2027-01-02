import type { DirectoryReader } from './types.ts';
import {
  NE_UNION_SCHOOL_BOARDS_MA,
  readNeUnionSchoolBoards,
} from '../../../sources/state-local-rosters/ne-union-school-boards.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  MA_BOSTON_COUNCIL,
  readBostonCouncil,
} from '../../../sources/state-local-rosters/ma-boston-council.ts';
import {
  MA_MSA_SHERIFFS,
  readMaMsaSheriffs,
} from '../../../sources/state-local-rosters/ma-msa-sheriffs.ts';
import {
  MA_SOMERVILLE_COUNCIL,
  readMaSomervilleCouncil,
} from '../../../sources/state-local-rosters/ma-somerville-council.ts';
import {
  MA_DLS_OFFICIALS,
  readMaDlsOfficials,
} from '../../../sources/state-local-rosters/ma-dls-officials.ts';
import {
  MA_HOUSING_PLANS,
  readMaHousingPlans,
} from '../../../sources/state-local-rosters/ma-housing-plans.ts';
import {
  MA_TOWN_BOARDS,
  readMaTownBoards,
} from '../../../sources/state-local-rosters/ma-town-boards.ts';
import { MA_MMA_TOWNS, readMaMmaTowns } from '../../../sources/state-local-rosters/ma-mma-towns.ts';
import {
  MA_RTM_ROSTERS,
  readMaRtmRosters,
} from '../../../sources/state-local-rosters/ma-rtm-rosters.ts';
import {
  MA_MMA_MUNICIPAL,
  readMaMmaMunicipal,
} from '../../../sources/state-local-rosters/ma-mma-municipal.ts';
import {
  MA_MILTON_TOWN_MEETING,
  MA_WELLESLEY_TOWN_MEETING,
  readMiltonTownMeeting,
  readWellesleyTownMeeting,
} from '../../../sources/state-local-rosters/ma-town-meeting.ts';
import {
  MA_AUBURN_TOWN_MEETING,
  MA_BILLERICA_TOWN_MEETING,
  MA_BURLINGTON_TOWN_MEETING,
  MA_FALMOUTH_TOWN_MEETING,
  MA_MILFORD_TOWN_MEETING,
  MA_NEEDHAM_TOWN_MEETING,
  MA_READING_TOWN_MEETING,
  MA_SAUGUS_TOWN_MEETING,
  MA_SOUTH_HADLEY_TOWN_MEETING,
  MA_STOUGHTON_TOWN_MEETING,
  MA_SWAMPSCOTT_TOWN_MEETING,
  MA_WALPOLE_TOWN_MEETING,
  MA_WINCHESTER_TOWN_MEETING,
  readAuburnTownMeeting,
  readBillericaTownMeeting,
  readBurlingtonTownMeeting,
  readFalmouthTownMeeting,
  readMilfordTownMeeting,
  readNeedhamTownMeeting,
  readReadingTownMeeting,
  readSaugusTownMeeting,
  readSouthHadleyTownMeeting,
  readStoughtonTownMeeting,
  readSwampscottTownMeeting,
  readWalpoleTownMeeting,
  readWinchesterTownMeeting,
} from '../../../sources/state-local-rosters/ma-town-meetings-wave2.ts';
import {
  MA_MACD_CONSERVATION_WEBSITES,
  readMaMacdConservationWebsites,
} from '../../../sources/state-local-rosters/ma-macd-conservation-websites.ts';
import {
  MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS,
  readMassDemsLocalChairs,
  MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS,
  readMassGopLocalChairs,
  MA_REPUBLICAN_STATE_COMMITTEE,
  readMassGopStateCommittee,
  MA_DEMOCRATIC_STATE_COMMITTEE,
  readMassDemsStateCommittee,
} from '../../../sources/state-local-rosters/ma-party-batch1.ts';
import {
  MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES,
  readMaBostonDemocraticWardCommittees,
  MA_BOSTON_REPUBLICAN_WARD_COMMITTEES,
  readMaBostonRepublicanWardCommittees,
  MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES,
  readMaCambridgeDemocraticWardCommittees,
  MA_SOMERVILLE_WARD_COMMITTEES,
  readMaSomervilleWardCommittees,
} from '../../../sources/state-local-rosters/ma-ward-committees.ts';
import {
  MA_EARLY_CLERK_WINDOWS,
  readMaEarlyClerkWindows,
} from '../../../sources/state-local-rosters/me-ma-ward-and-early-papers.ts';
export {
  MA_COUNCIL_CHOSEN_MAYOR_EXCLUSIONS,
  MA_CR94_CITY_SPLIT_SPECS,
  MA_DIRECT_MAYOR_ROUTES,
  MA_EXISTING_MAYOR_TEMPLATES,
  auditWalthamContestTotals,
  diffMaCandidateEditions,
  evaluateMaMayorRoute,
  normalizeMaClerkPaperRow,
  partitionMaMunicipalOfficials,
  planMaCouncilSplitMigration,
  reconcileMaOcpfCouncilRoles,
} from '../../../sources/state-local-rosters/ma-city-office-routing.ts';

export const READERS: readonly DirectoryReader[] = [
  [MA_BOSTON_COUNCIL.key, readBostonCouncil],
  [MA_MACD_CONSERVATION_WEBSITES.key, readMaMacdConservationWebsites],
  [MA_MSA_SHERIFFS.key, readMaMsaSheriffs],
  [MA_SOMERVILLE_COUNCIL.key, readMaSomervilleCouncil],
  [MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS.key, readMassDemsLocalChairs],
  [MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS.key, readMassGopLocalChairs],
  [MA_REPUBLICAN_STATE_COMMITTEE.key, readMassGopStateCommittee],
  [MA_DEMOCRATIC_STATE_COMMITTEE.key, readMassDemsStateCommittee],
  [MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES.key, (ctx) => readMaBostonDemocraticWardCommittees(ctx)],
  [MA_BOSTON_REPUBLICAN_WARD_COMMITTEES.key, (ctx) => readMaBostonRepublicanWardCommittees(ctx)],
  [
    MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES.key,
    (ctx) => readMaCambridgeDemocraticWardCommittees(ctx),
  ],
  [MA_DLS_OFFICIALS.key, (ctx) => readMaDlsOfficials(ctx)],
  [MA_HOUSING_PLANS.key, (ctx) => readMaHousingPlans(ctx)],
  [MA_TOWN_BOARDS.key, (ctx) => readMaTownBoards(ctx)],
  [MA_RTM_ROSTERS.key, (ctx) => readMaRtmRosters(ctx)],
  [MA_MMA_MUNICIPAL.key, (ctx) => readMaMmaMunicipal(ctx)],
  [MA_BILLERICA_TOWN_MEETING.key, (ctx) => readBillericaTownMeeting(ctx)],
  [MA_WINCHESTER_TOWN_MEETING.key, (ctx) => readWinchesterTownMeeting(ctx)],
  [MA_BURLINGTON_TOWN_MEETING.key, (ctx) => readBurlingtonTownMeeting(ctx)],
  [MA_WALPOLE_TOWN_MEETING.key, (ctx) => readWalpoleTownMeeting(ctx)],
  [MA_SWAMPSCOTT_TOWN_MEETING.key, (ctx) => readSwampscottTownMeeting(ctx)],
  [MA_MILFORD_TOWN_MEETING.key, (ctx) => readMilfordTownMeeting(ctx)],
  [MA_NEEDHAM_TOWN_MEETING.key, (ctx) => readNeedhamTownMeeting(ctx)],
  [MA_STOUGHTON_TOWN_MEETING.key, (ctx) => readStoughtonTownMeeting(ctx)],
  [MA_FALMOUTH_TOWN_MEETING.key, (ctx) => readFalmouthTownMeeting(ctx)],
  [MA_READING_TOWN_MEETING.key, (ctx) => readReadingTownMeeting(ctx)],
  [MA_SOUTH_HADLEY_TOWN_MEETING.key, (ctx) => readSouthHadleyTownMeeting(ctx)],
  [MA_AUBURN_TOWN_MEETING.key, (ctx) => readAuburnTownMeeting(ctx)],
  [MA_SAUGUS_TOWN_MEETING.key, (ctx) => readSaugusTownMeeting(ctx)],
  [MA_MMA_TOWNS.key, (ctx) => readMaMmaTowns(ctx)],
  civicPatchVerifiedReader('MA'),
  [MA_WELLESLEY_TOWN_MEETING.key, (ctx) => readWellesleyTownMeeting(ctx)],
  [MA_MILTON_TOWN_MEETING.key, (ctx) => readMiltonTownMeeting(ctx)],
  [MA_EARLY_CLERK_WINDOWS.key, (ctx) => readMaEarlyClerkWindows(ctx)],
  [MA_SOMERVILLE_WARD_COMMITTEES.key, (ctx) => readMaSomervilleWardCommittees(ctx)],
  [NE_UNION_SCHOOL_BOARDS_MA.key, (ctx) => readNeUnionSchoolBoards(ctx, 'MA')],
];

export const GATED_READERS: readonly string[] = [
  MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES.key,
  MA_BOSTON_REPUBLICAN_WARD_COMMITTEES.key,
  MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES.key,
];

export {
  detectMaWeekdayConflict,
  evaluateMaFilingFormControl,
  parseMaEarlyFilingNotice,
} from './ma-early-filings.ts';
export type {
  MaEarlyFilingNotice,
  MaEarlyOpening,
  MaFormControlEvaluation,
  MaWeekdayConflict,
} from './ma-early-filings.ts';
