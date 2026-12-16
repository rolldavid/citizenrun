import { LIMITS } from '@citizenrun/shared';
import type { FEED_DWELL_MAX_MS, FEED_EVENT_SNAPSHOTS_MAX } from '@citizenrun/shared';

// The app entry of the shared package carries FEED_DWELL_MAX_MS and FEED_EVENT_SNAPSHOTS_MAX as
// types only, so their values are written here and the compiler holds them equal to the shared ones.
export const FEED_EVENT_TRACKING = {
  impressionMs: 1_000, // E-FEED-02: half visible for one continuous second
  flushIntervalMs: 10_000, // E-FEED-02: batches every 10 seconds
  sessionIdleMs: 1_800_000, // E-FEED-02: sessionId renewed after 30 minutes with no event
  maxEventsPerBatch: LIMITS.feedEventsPerBatch, // L-limits
  maxSnapshotsPerBatch: 5 satisfies typeof FEED_EVENT_SNAPSHOTS_MAX, // E-FEED-02
  maxDwellMs: 600_000 satisfies typeof FEED_DWELL_MAX_MS, // E-FEED-02, CTL-55
  maxQueuedEvents: 500, // feed event tracker: the oldest events go first beyond this
  sendWindowMs: 60_000, // CTL-55: batches a minute
  maxSendsPerWindow: 6, // CTL-55
  intervalSendsPerWindow: 5, // feed event tracker: one send of each window kept for the background flush
} as const;
