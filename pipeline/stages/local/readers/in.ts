import type { DirectoryReader } from './types.ts';
import { IN_AIM, readInAim } from '../../../sources/state-local-rosters/in-aim.ts';
import {
  IN_ICAA_ASSESSORS,
  readInIcaaAssessors,
} from '../../../sources/state-local-rosters/in-icaa-assessors.ts';
import {
  IN_CARMEL_COUNCIL,
  readInCarmelCouncil,
} from '../../../sources/state-local-rosters/in-carmel-council.ts';
import {
  IN_IASWCD_SWCD_WEBSITES,
  readInIaswcdSwcdWebsites,
} from '../../../sources/state-local-rosters/in-iaswcd-swcd-websites.ts';
import {
  IN_COURTS_JUDGES,
  readInCourtsJudges,
} from '../../../sources/state-local-rosters/in-courts-judges.ts';
import {
  IN_ACCCIND_CLERKS,
  readInAcccindClerks,
} from '../../../sources/state-local-rosters/in-acccind-clerks.ts';
import {
  IN_IRA_RECORDERS,
  readInIraRecorders,
} from '../../../sources/state-local-rosters/in-ira-recorders.ts';
import {
  IN_GATEWAY_BONDS,
  readInGatewayBonds,
} from '../../../sources/state-local-rosters/in-gateway-bonds.ts';
import {
  IN_AUDIT_OFFICIALS,
  readInAuditOfficials,
} from '../../../sources/state-local-rosters/in-audit-officials.ts';
import {
  IN_PRECINCT_COMMITTEEMEN,
  readInPrecinctCommitteemen,
} from '../../../sources/state-local-rosters/in-precinct-committeemen.ts';
import {
  IN_TOWN_COUNCILS,
  readInTownCouncils,
} from '../../../sources/state-local-rosters/in-town-councils.ts';
import {
  IN_ENR_SCHOOL_BOARDS,
  readInEnrSchoolBoardsSave,
} from '../../../sources/state-local-rosters/in-enr-school-boards.ts';
import {
  IN_GATEWAY_100R_SOURCE,
  readInGateway100R,
} from '../../../sources/state-local-rosters/in-gateway-100r.ts';

export const READERS: readonly DirectoryReader[] = [
  [IN_AIM.key, readInAim],
  [IN_IASWCD_SWCD_WEBSITES.key, readInIaswcdSwcdWebsites],
  [IN_IRA_RECORDERS.key, readInIraRecorders],
  [IN_ACCCIND_CLERKS.key, readInAcccindClerks],
  [IN_ICAA_ASSESSORS.key, readInIcaaAssessors],
  [IN_CARMEL_COUNCIL.key, readInCarmelCouncil],
  [IN_COURTS_JUDGES.key, (ctx) => readInCourtsJudges(ctx)],
  [IN_AUDIT_OFFICIALS.key, (ctx) => readInAuditOfficials(ctx)],
  [IN_GATEWAY_BONDS.key, (ctx) => readInGatewayBonds(ctx)],
  [IN_PRECINCT_COMMITTEEMEN.key, (ctx) => readInPrecinctCommitteemen(ctx)],
  [IN_TOWN_COUNCILS.key, (ctx) => readInTownCouncils(ctx)],
  [IN_ENR_SCHOOL_BOARDS.key, (ctx) => readInEnrSchoolBoardsSave(ctx)],
  [IN_GATEWAY_100R_SOURCE.key, (ctx) => readInGateway100R(ctx)],
];

export const GATED_READERS: readonly string[] = [
  IN_AIM.key,
  IN_PRECINCT_COMMITTEEMEN.key,
  IN_ENR_SCHOOL_BOARDS.key,
];
