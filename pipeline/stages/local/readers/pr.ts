import type { DirectoryReader } from './types.ts';
import {
  PR_MUNICIPAL_LEGISLATURES,
  readPrMunicipalLegislatures,
} from '../../../sources/state-local-rosters/pr-municipal-legislatures.ts';

export const READERS: readonly DirectoryReader[] = [
  [PR_MUNICIPAL_LEGISLATURES.key, (ctx) => readPrMunicipalLegislatures(ctx)],
];

export const GATED_READERS: readonly string[] = [];
