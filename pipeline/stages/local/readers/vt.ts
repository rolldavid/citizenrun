import type { DirectoryReader } from './types.ts';
import {
  NE_UNION_SCHOOL_BOARDS_VT,
  readNeUnionSchoolBoards,
} from '../../../sources/state-local-rosters/ne-union-school-boards.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  VT_CLERKS_TREASURERS,
  readVtClerksTreasurers,
} from '../../../sources/state-local-rosters/vt-clerks.ts';
import { vtBooks, readVtTown } from '../../../sources/state-local-rosters/vt-towns.ts';
import { VT_JP, readVtJustices } from '../../../sources/state-local-rosters/vt-justices.ts';
import {
  VT_MUNICIPAL_WEBSITES,
  readVtMunicipalWebsites,
} from '../../../sources/state-local-rosters/vt-websites.ts';
import {
  VT_SAS_STATES_ATTORNEYS,
  readVtSasStatesAttorneys,
} from '../../../sources/state-local-rosters/vt-sas-states-attorneys.ts';
import {
  VT_DEMOCRATIC_STATE_COMMITTEE,
  readStatePartyBatch19,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  VT_NOV_2026_WINNERS_ID,
  readVtNov2026Winners,
} from '../../../sources/state-local-rosters/vt-nov-2026-winners.ts';
import {
  VT_SCHOOL_BOARDS_ID,
  readVtSchoolBoards,
} from '../../../sources/state-local-rosters/vt-school-boards.ts';
import {
  VT_TOWN_MEETINGS,
  readVtTownMeetings,
} from '../../../sources/state-local-rosters/vt-town-meetings-2026.ts';
import {
  VT_TOWN_CANDIDATES,
  readVtTownCandidates,
} from '../../../sources/nh-vt-town-candidates.ts';
import {
  VT_TOWN_REPORTS,
  readVtTownReports,
} from '../../../sources/state-local-rosters/new-england-town-reports.ts';

export const READERS: readonly DirectoryReader[] = [
  ...vtBooks.map((s): DirectoryReader => [s.key, (ctx) => readVtTown(ctx, s)]),
  [VT_JP, (ctx) => readVtJustices(ctx)],
  [VT_CLERKS_TREASURERS.key, (ctx) => readVtClerksTreasurers(ctx)],
  [VT_MUNICIPAL_WEBSITES.key, readVtMunicipalWebsites],
  [VT_SAS_STATES_ATTORNEYS.key, readVtSasStatesAttorneys],
  [
    VT_DEMOCRATIC_STATE_COMMITTEE.key,
    (ctx) => readStatePartyBatch19(ctx, 'vt-democratic-state-committee'),
  ],
  [VT_NOV_2026_WINNERS_ID, readVtNov2026Winners],
  [VT_SCHOOL_BOARDS_ID, readVtSchoolBoards],
  [NE_UNION_SCHOOL_BOARDS_VT.key, (ctx) => readNeUnionSchoolBoards(ctx, 'VT')],
  [VT_TOWN_MEETINGS.key, readVtTownMeetings],
  [VT_TOWN_CANDIDATES.key, (ctx) => readVtTownCandidates(ctx)],
  [VT_TOWN_REPORTS.key, (ctx) => readVtTownReports(ctx)],
  civicPatchVerifiedReader('VT'),
];

export const GATED_READERS: readonly string[] = [
  ...vtBooks.map((s) => s.key),
  VT_JP,
  VT_DEMOCRATIC_STATE_COMMITTEE.key,
];
