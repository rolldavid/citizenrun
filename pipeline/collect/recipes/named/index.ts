// The named collect recipes (D-1005 item 1): New Hampshire's exports, Ohio's feature-flag check,
// Colorado TRACER's yearly files, and the ASP.NET grid exports of VoteWA, Montana and TRACER.
import type { CollectRecipe } from '../../types.ts';
import {
  MONTANA_CANDIDATES,
  TRACER_RESULTS,
  VOTEWA_CANDIDATES,
  VOTEWA_SCHEDULED_RACES,
  aspnetListRecipe,
} from './aspnet.ts';
import { coTracerBulkRecipe } from './co-tracer-bulk.ts';
import { nhCfsRecipe } from './nh-cfs.ts';
import { ohCfsFlagRecipe } from './oh-cfs-flag.ts';

export const NAMED_RECIPES: readonly CollectRecipe[] = Object.freeze(
  [
    nhCfsRecipe(),
    ohCfsFlagRecipe(),
    coTracerBulkRecipe(),
    aspnetListRecipe(VOTEWA_CANDIDATES),
    aspnetListRecipe(VOTEWA_SCHEDULED_RACES),
    aspnetListRecipe(MONTANA_CANDIDATES),
    aspnetListRecipe(TRACER_RESULTS),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
);
