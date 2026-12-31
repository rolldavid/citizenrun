import type { DirectoryReader } from './types.ts';
import { MD_MANUAL, readMarylandManual } from '../../../sources/state-local-rosters/md.ts';
import {
  MD_CARROLL_PARTY,
  readCarrollParty,
} from '../../../sources/state-local-rosters/md-carroll-party.ts';
import {
  MD_CALVERT_REPUBLICAN_COMMITTEE,
  readCalvertParty,
} from '../../../sources/state-local-rosters/md-party-batch2.ts';
import {
  MD_FREDERICK_PARTY,
  readFrederickParty,
  MD_ANNE_ARUNDEL_PARTY,
  readAnneArundelParty,
} from '../../../sources/state-local-rosters/md-party-batch1.ts';
import {
  MD_MONTGOMERY_DEM_PARTY,
  readMontgomeryDemocraticCommittee,
  MD_BALTIMORE_GOP_PARTY,
  readBaltimoreRepublicanCommittee,
  MD_WORCESTER_DEM_PARTY,
  readWorcesterDemocraticCommittee,
} from '../../../sources/state-local-rosters/md-party-batch3.ts';
import {
  MD_MSA_APPELLATE_JUDGES,
  readMdMsaAppellateJudges,
} from '../../../sources/state-local-rosters/md-msa-appellate-judges.ts';
import {
  MD_MSA_CIRCUIT_JUDGES,
  readMdMsaCircuitJudges,
} from '../../../sources/state-local-rosters/md-msa-circuit-judges.ts';
import {
  MD_MSA_COURT_OFFICERS,
  readMdMsaCourtOfficers,
} from '../../../sources/state-local-rosters/md-msa-court-officers.ts';
import {
  MD_MONTGOMERY_COUNCIL,
  readMontgomeryCouncil,
} from '../../../sources/state-local-rosters/md-montgomery-council.ts';
import {
  MD_MSA_SHERIFFS,
  readMdMsaSheriffs,
} from '../../../sources/state-local-rosters/md-msa-sheriffs.ts';
import {
  MD_MML_WEBSITES,
  readMdMmlWebsites,
} from '../../../sources/state-local-rosters/md-mml-websites.ts';
import {
  MD_MONTGOMERY_SCHOOL_BOARD,
  readMdMontgomerySchoolBoard,
} from '../../../sources/state-local-rosters/md-montgomery-school-board.ts';
import {
  MD_PRINCEGEORGES_COUNCIL,
  readMdPrinceGeorgesCouncil,
} from '../../../sources/state-local-rosters/md-princegeorges-council.ts';
import {
  MD_FRIENDSHIP_HEIGHTS_COUNCIL,
  readFriendshipHeightsCouncil,
} from '../../../sources/state-local-rosters/md-friendship-heights.ts';
import {
  MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES,
  readMdManualDemocraticCentralCommittees,
  MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES,
  readMdManualRepublicanCentralCommittees,
} from '../../../sources/state-local-rosters/md-party-batch4.ts';
import {
  MD_MUNICIPAL_ELECTIONS,
  readMdMunicipalElections,
} from '../../../sources/md-municipal-elections.ts';

export const READERS: readonly DirectoryReader[] = [
  [MD_MANUAL.key, (ctx) => readMarylandManual(ctx)],
  [MD_CARROLL_PARTY.key, readCarrollParty],
  [MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES.key, readMdManualDemocraticCentralCommittees],
  [MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES.key, readMdManualRepublicanCentralCommittees],
  [MD_MONTGOMERY_COUNCIL.key, readMontgomeryCouncil],
  [MD_FREDERICK_PARTY.key, readFrederickParty],
  [MD_ANNE_ARUNDEL_PARTY.key, readAnneArundelParty],
  [MD_CALVERT_REPUBLICAN_COMMITTEE.key, readCalvertParty],
  [MD_MSA_SHERIFFS.key, readMdMsaSheriffs],
  [MD_MML_WEBSITES.key, readMdMmlWebsites],
  [MD_MONTGOMERY_DEM_PARTY.key, readMontgomeryDemocraticCommittee],
  [MD_BALTIMORE_GOP_PARTY.key, readBaltimoreRepublicanCommittee],
  [MD_WORCESTER_DEM_PARTY.key, readWorcesterDemocraticCommittee],
  [MD_PRINCEGEORGES_COUNCIL.key, readMdPrinceGeorgesCouncil],
  [MD_FRIENDSHIP_HEIGHTS_COUNCIL.key, readFriendshipHeightsCouncil],
  [MD_MONTGOMERY_SCHOOL_BOARD.key, readMdMontgomerySchoolBoard],
  [MD_MSA_CIRCUIT_JUDGES.key, (ctx) => readMdMsaCircuitJudges(ctx)],
  [MD_MSA_COURT_OFFICERS.key, (ctx) => readMdMsaCourtOfficers(ctx)],
  [MD_MSA_APPELLATE_JUDGES.key, (ctx) => readMdMsaAppellateJudges(ctx)],
  [MD_MUNICIPAL_ELECTIONS.key, (ctx) => readMdMunicipalElections(ctx)],
];

export const GATED_READERS: readonly string[] = [
  MD_CARROLL_PARTY.key,
  MD_FREDERICK_PARTY.key,
  MD_ANNE_ARUNDEL_PARTY.key,
  MD_CALVERT_REPUBLICAN_COMMITTEE.key,
  MD_MONTGOMERY_DEM_PARTY.key,
  MD_BALTIMORE_GOP_PARTY.key,
  MD_WORCESTER_DEM_PARTY.key,
];
