import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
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

export const READERS: readonly DirectoryReader[] = [
  [HI_HONOLULU_COUNCIL.key, readHonoluluCouncil],
  [HI_KAUAI_COUNCIL.key, readKauaiCouncil],
  [HI_MAUI_COUNCIL.key, readHiMauiCouncil],
  [HI_JUDICIARY_JUDGES.key, readHiJudiciaryJudges],
  civicPatchVerifiedReader('HI'),
];

export const GATED_READERS: readonly string[] = [];
