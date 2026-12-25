export {
  FRESHNESS_FAMILIES,
  FRESHNESS_TARGET_HOURS,
  NEAR_DEADLINE_DAYS,
  STORED_CHECK_LAG_HOURS,
  fieldFamily,
  isNearDeadline,
  isPastTarget,
  isStoredPastTarget,
} from './targets.ts';
export type { FreshnessContext, FreshnessFamily, FreshnessTable } from './targets.ts';
