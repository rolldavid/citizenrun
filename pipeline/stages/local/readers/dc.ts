import type { DirectoryReader } from './types.ts';
import { DC_ANC, readAncDirectory } from '../../../sources/state-local-rosters/dc-anc.ts';
import {
  DC_DEMOCRATIC_STATE_COMMITTEE,
  readDcDemocraticStateCommittee,
} from '../../../sources/state-local-rosters/dc-democratic-state-committee.ts';
import {
  DC_COUNCIL_MEMBERS,
  readDcCouncilMembers,
} from '../../../sources/state-local-rosters/dc-council-members.ts';
import {
  DC_SBOE_MEMBERS,
  readDcSboeMembers,
} from '../../../sources/state-local-rosters/dc-sboe-members.ts';

export const READERS: readonly DirectoryReader[] = [
  [DC_ANC.key, readAncDirectory],
  [DC_COUNCIL_MEMBERS.key, readDcCouncilMembers],
  [DC_SBOE_MEMBERS.key, readDcSboeMembers],
  [DC_DEMOCRATIC_STATE_COMMITTEE.key, readDcDemocraticStateCommittee],
];

export const GATED_READERS: readonly string[] = [DC_ANC.key];
