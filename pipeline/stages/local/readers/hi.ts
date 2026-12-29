import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  HI_ERS_TRUSTEES,
  readHiErsTrustees,
} from '../../../sources/state-local-rosters/hi-ers-trustees.ts';
import {
  HI_HONOLULU_CLERK,
  readHonoluluClerk,
} from '../../../sources/state-local-rosters/hi-honolulu-clerk.ts';
import {
  HI_HONOLULU_COUNCIL,
  readHonoluluCouncil,
} from '../../../sources/state-local-rosters/hi-honolulu-council.ts';
import {
  HI_KAUAI_COUNCIL,
  readKauaiCouncil,
} from '../../../sources/state-local-rosters/hi-kauai-council.ts';
import {
  HI_JUDICIARY_JUDGES,
  readHiJudiciaryJudges,
} from '../../../sources/state-local-rosters/hi-judiciary-judges.ts';
import {
  HI_MAUI_COUNCIL,
  readHiMauiCouncil,
} from '../../../sources/state-local-rosters/hi-maui-council.ts';
import {
  HI_OHA_TRUSTEES,
  readHiOhaTrustees,
} from '../../../sources/state-local-rosters/hi-oha-trustees.ts';

export const READERS: readonly DirectoryReader[] = [
  [HI_HONOLULU_COUNCIL.key, readHonoluluCouncil],
  [HI_HONOLULU_CLERK.key, readHonoluluClerk],
  [HI_KAUAI_COUNCIL.key, readKauaiCouncil],
  [HI_MAUI_COUNCIL.key, readHiMauiCouncil],
  [HI_OHA_TRUSTEES.key, readHiOhaTrustees],
  [HI_ERS_TRUSTEES.key, readHiErsTrustees],
  [HI_JUDICIARY_JUDGES.key, readHiJudiciaryJudges],
  civicPatchVerifiedReader('HI'),
];

export const GATED_READERS: readonly string[] = [];
