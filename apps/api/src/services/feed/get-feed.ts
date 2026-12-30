import { feedOpen } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { ApiError, FEED_CONSTANTS, newId, parseFeedCursor } from '@citizenrun/shared';
import type { FeedPage, GetFeedQuery } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { flagsOf } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { feedReadContextOf } from '../civic/loaders.ts';
import { recordContextReader } from '../records/context.ts';
import { buildSnapshot, loadSnapshot, newestSnapshot } from './build-snapshot.ts';
import type { FeedDeps, FeedSnapshotRow } from './build-snapshot.ts';
import { readFeedPage } from './read-page.ts';
import type { FeedReadContext } from './read-page.ts';

// E-FEED-01: reuse, refresh, the one build per 30 seconds, continuations and the
// end of the feed, over the snapshot store and the page reader. Snapshot ages are compared in code
// against deps.clock (TC-01). Nothing here is logged: no cursor, key, position or arm.

const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const REUSE_MS = FEED_CONSTANTS.snapshotReuseHours * HOUR_MS;
const MIN_INTERVAL_MS = FEED_CONSTANTS.snapshotMinIntervalSeconds * SECOND_MS;

type Platform = 'ios' | 'android' | 'web';

type Run = {
  viewer: { id: string };
  limit: number;
  now: Date;
  platform: Platform;
  feedDeps: FeedDeps;
  civic: FeedReadContext;
  deps: Deps;
};

function ageMs(snapshot: FeedSnapshotRow, now: Date): number {
  return now.getTime() - snapshot.createdAt.getTime();
}

/**
 * One build of a user at a time, so the 30-second rule holds under concurrency (the pattern of
 * PC3C-51). Taken before the newest snapshot is read.
 */
async function lockBuilds(tx: Tx, viewerId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('feed_build:' || ${viewerId}::text, 0))`,
  );
}

function pageFrom(tx: Tx, run: Run, snapshot: FeedSnapshotRow, offset: number): Promise<FeedPage> {
  return readFeedPage(
    tx,
    run.viewer,
    snapshot,
    offset,
    run.limit,
    run.now,
    run.feedDeps,
    run.civic,
  );
}

/** Step 2: the continuation of a snapshot paged to its end. */
async function continuation(run: Run, snapshot: FeedSnapshotRow): Promise<FeedPage> {
  await run.deps.modelCache.ensureFresh(run.now);
  return run.deps.db.transaction(async (tx) => {
    await lockBuilds(tx, run.viewer.id);
    const newest = await newestSnapshot(tx, run.viewer.id);
    if (newest !== null) {
      const age = ageMs(newest, run.now);
      if (age < MIN_INTERVAL_MS) {
        throw new ApiError('rate_limited', {
          retryAfterSeconds: Math.max(1, Math.ceil((MIN_INTERVAL_MS - age) / SECOND_MS)),
        });
      }
    }
    const built = await buildSnapshot(
      tx,
      run.viewer,
      { continuationOf: snapshot, platform: run.platform, now: run.now, rng: run.deps.rng },
      run.feedDeps,
    );
    if (built === null) {
      return {
        items: [],
        nextCursor: null,
        snapshotId: snapshot.id,
        snapshotCreatedAt: snapshot.createdAt.toISOString(),
        endOfFeed: true,
      };
    }
    return pageFrom(tx, run, built, 0);
  });
}

/** Step 3: the first page, from the newest snapshot or a new one. */
async function firstPage(run: Run, refresh: boolean): Promise<FeedPage> {
  await run.deps.modelCache.ensureFresh(run.now);
  return run.deps.db.transaction(async (tx) => {
    await lockBuilds(tx, run.viewer.id);
    const newest = await newestSnapshot(tx, run.viewer.id);
    if (newest !== null) {
      const age = ageMs(newest, run.now);
      // Reuse under 24 hours; PC3C-23: a refresh inside 30 seconds returns the newest.
      if ((!refresh && age < REUSE_MS) || (refresh && age < MIN_INTERVAL_MS)) {
        return pageFrom(tx, run, newest, 0);
      }
    }
    const built = await buildSnapshot(
      tx,
      run.viewer,
      { continuationOf: null, platform: run.platform, now: run.now, rng: run.deps.rng },
      run.feedDeps,
    );
    if (built === null) {
      throw new Error('A first snapshot was not stored.');
    }
    return pageFrom(tx, run, built, 0);
  });
}

/**
 * The feed while the feed is closed: empty and at its end, whatever page is asked for, so an
 * installed app shows its empty state and asks no further. No snapshot is read or stored.
 */
function closedFeed(query: GetFeedQuery, now: Date): FeedPage {
  return {
    items: [],
    nextCursor: null,
    snapshotId: query.cursor === undefined ? newId() : parseFeedCursor(query.cursor).s,
    snapshotCreatedAt: now.toISOString(),
    endOfFeed: true,
  };
}

/** E-FEED-01: one page of the viewer's feed. */
export async function getFeed(
  deps: Deps,
  viewer: Viewer,
  query: GetFeedQuery,
  platform: Platform,
): Promise<FeedPage> {
  const now = deps.clock.now();
  if (!feedOpen()) {
    return closedFeed(query, now);
  }
  // Read before any transaction opens: a read inside one takes a second pool connection, and enough
  // feeds at once then wait on each other for ever.
  const featuresOn = await flagsOf(deps).isOn('feed_features_on');
  const record = await recordContextReader(deps, now);
  const run: Run = {
    viewer: { id: viewer.userId },
    limit: query.limit,
    now,
    platform,
    feedDeps: { modelCache: deps.modelCache, isFlagOn: () => Promise.resolve(featuresOn) },
    civic: { ...feedReadContextOf(deps), record },
    deps,
  };

  if (query.cursor === undefined) {
    return firstPage(run, query.refresh === '1');
  }

  // Step 1: with a cursor; refresh is ignored.
  const cursor = parseFeedCursor(query.cursor);
  const snapshot = await loadSnapshot(deps.db, viewer.userId, cursor.s);
  if (snapshot === null || ageMs(snapshot, now) >= REUSE_MS) {
    throw new ApiError('snapshot_expired');
  }
  if (cursor.o > snapshot.items.length) {
    throw new ApiError('invalid_cursor');
  }
  if (cursor.o === snapshot.items.length) {
    return continuation(run, snapshot);
  }
  return deps.db.transaction((tx) => pageFrom(tx, run, snapshot, cursor.o));
}
