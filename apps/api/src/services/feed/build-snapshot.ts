import type { Db, Tx } from '@citizenrun/db';
import {
  FEED_CONSTANTS,
  FeedSnapshotItemSchema,
  buildFeed,
  feedArm,
  newId,
  officeIdOfItemKey,
  shouldLogFeatures,
  uuidFloor,
} from '@citizenrun/shared';
import type { FeedSnapshotItem, FeedUser } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ModelCache } from './model-cache.ts';
import { gatherFeedCandidates, loadViewerContext } from './sources.ts';

// L-feed-snapshot-store: builds one snapshot from the candidates of L-feed-sources with buildFeed
// and stores the items exactly as built (D-424). Snapshot ages are the caller's, in deps.clock
// time, so created_at is stamped with the caller's now; the windows of feed_seen and of the
// sources are compared in SQL with now(). Nothing here is logged: no key, position or arm leaves
// this file.

const HOUR_MS = 60 * 60 * 1000;

export type FeedSnapshotRow = {
  id: string;
  userId: string;
  arm: 'rules' | 'model';
  modelVersion: string | null;
  logFeatures: boolean;
  items: FeedSnapshotItem[];
  createdAt: Date;
};

export type FeedDeps = {
  modelCache: ModelCache;
  isFlagOn(key: 'feed_events_on' | 'feed_features_on'): Promise<boolean>;
};

export type BuildSnapshotOptions = {
  continuationOf: FeedSnapshotRow | null;
  platform: 'ios' | 'android' | 'web';
  now: Date;
  rng: () => number;
  /** Tests only: replaces newId for the snapshot's id. */
  newSnapshotId?: () => string;
};

export type DropLoad = {
  hiddenKeys: Set<string>;
  recentlySeenKeys: Set<string>;
  servedKeys: Set<string>;
};

const StoredItemsSchema = FeedSnapshotItemSchema.array().max(FEED_CONSTANTS.snapshotMaxItems);

const ArmSchema = z.enum(['rules', 'model']);

type SnapshotDbRow = {
  id: string;
  user_id: string;
  arm: string;
  model_version: string | null;
  log_features: boolean;
  items: unknown;
  created_ms: number | string;
};

function toRow(row: SnapshotDbRow): FeedSnapshotRow {
  return {
    id: row.id,
    userId: row.user_id,
    arm: ArmSchema.parse(row.arm),
    modelVersion: row.model_version,
    logFeatures: row.log_features,
    items: StoredItemsSchema.parse(row.items),
    createdAt: new Date(Number(row.created_ms)),
  };
}

const SNAPSHOT_COLUMNS = sql`id, user_id, arm, model_version, log_features, items,
  (extract(epoch from created_at) * 1000)::float8 as created_ms`;

/** One snapshot of the viewer by its id, or null when it does not exist or is another user's. */
export async function loadSnapshot(
  tx: Tx | Db,
  viewerId: string,
  id: string,
): Promise<FeedSnapshotRow | null> {
  // index: feed_snapshots_pkey
  const [row] = await tx.execute<SnapshotDbRow>(
    sql`select ${SNAPSHOT_COLUMNS} from feed_snapshots
        where id = ${id}::uuid and user_id = ${viewerId}::uuid`,
    'objects',
  );
  return row === undefined ? null : toRow(row);
}

/** The viewer's newest snapshot, or null when there is none. */
export async function newestSnapshot(tx: Tx, viewerId: string): Promise<FeedSnapshotRow | null> {
  // index: feed_snapshots_user
  const [row] = await tx.execute<SnapshotDbRow>(
    sql`select ${SNAPSHOT_COLUMNS} from feed_snapshots
        where user_id = ${viewerId}::uuid
        order by id desc
        limit 1`,
    'objects',
  );
  return row === undefined ? null : toRow(row);
}

/** The DropContext of L-feed-drop for the viewer; servedKeys only for a continuation (L-feed-continuation). */
export async function loadDropContext(
  tx: Tx,
  viewerId: string,
  continuation: boolean,
  now: Date,
): Promise<DropLoad> {
  // index: feed_hides primary key
  const hidden = await tx.execute<{ item_key: string }>(
    sql`select item_key from feed_hides where user_id = ${viewerId}::uuid`,
    'objects',
  );
  // index: feed_seen primary key (user_id prefix)
  const seen = await tx.execute<{ item_key: string }>(
    sql`select item_key from feed_seen
        where user_id = ${viewerId}::uuid
          and last_shown_at > now() - make_interval(days => ${FEED_CONSTANTS.sources.officeSeenDays}::int)`,
    'objects',
  );
  let served: { item_key: string | null }[] = [];
  if (continuation) {
    // The last 24 hours of reuse, as a primary-key range from the uuid floor.
    const floor = uuidFloor(new Date(now.getTime() - FEED_CONSTANTS.snapshotReuseHours * HOUR_MS));
    // index: feed_snapshots_user
    served = await tx.execute<{ item_key: string | null }>(
      sql`select distinct jsonb_array_elements(items) ->> 'key' as item_key
          from feed_snapshots
          where user_id = ${viewerId}::uuid and id >= ${floor}::uuid`,
      'objects',
    );
  }
  return {
    hiddenKeys: new Set(hidden.map((row) => row.item_key)),
    recentlySeenKeys: new Set(seen.map((row) => row.item_key)),
    servedKeys: new Set(
      served.map((row) => row.item_key).filter((key): key is string => key !== null),
    ),
  };
}

/** The viewer's affinities keyed `<kind>:<key>`; read only when personalisation is on (INV-20). */
async function loadAffinities(
  tx: Tx,
  viewerId: string,
  personalize: boolean,
): Promise<ReadonlyMap<string, number>> {
  if (!personalize) {
    return new Map();
  }
  // index: user_affinities primary key (user_id prefix)
  const rows = await tx.execute<{ kind: string; key: string; weight: number | string }>(
    sql`select kind, key, weight from user_affinities where user_id = ${viewerId}::uuid`,
    'objects',
  );
  return new Map(rows.map((row) => [`${row.kind}:${row.key}`, Number(row.weight)]));
}

/**
 * Builds and stores one snapshot for the viewer (L-feed-snapshot-store). Returns null, and stores
 * nothing, when a continuation yields no item (PC3C-35); a first snapshot is stored even when
 * empty. Throws when buildFeed returns items that are not FeedSnapshotItem[].
 */
export async function buildSnapshot(
  tx: Tx,
  viewer: { id: string },
  opts: BuildSnapshotOptions,
  deps: FeedDeps,
): Promise<FeedSnapshotRow | null> {
  const { now } = opts;
  // 1. Arm.
  const ctx = await loadViewerContext(tx, viewer.id, now);
  const cache = deps.modelCache.current();
  const { arm, modelVersion } = feedArm(viewer.id, ctx.personalize, cache.active);
  const ranker = arm === 'model' ? cache.ranker : null;

  // 2. Id and feature logging.
  const id = (opts.newSnapshotId ?? newId)();
  const logFeatures = shouldLogFeatures(
    id,
    ctx.personalize,
    await deps.isFlagOn('feed_features_on'),
  );

  // 3. Candidates, the drop context and the user.
  const drop = await loadDropContext(tx, viewer.id, opts.continuationOf !== null, now);
  const servedOfficeIds = new Set<string>();
  for (const key of drop.servedKeys) {
    const officeId = officeIdOfItemKey(key);
    if (officeId !== null) {
      servedOfficeIds.add(officeId);
    }
  }
  const candidates = await gatherFeedCandidates(tx, ctx, { now, servedOfficeIds });
  const user: FeedUser = {
    issues: ctx.issues,
    personalize: ctx.personalize,
    affinities: await loadAffinities(tx, viewer.id, ctx.personalize),
    hasDistricts: ctx.hasDistrictRows,
  };

  // 4. Order.
  const built = buildFeed({
    candidates,
    drop,
    user,
    arm,
    ranker,
    logFeatures,
    platform: opts.platform,
    rng: opts.rng,
  });

  // 5. Stored shape: validated, then stored as built (D-424).
  StoredItemsSchema.parse(built);

  // 6. Insert.
  if (built.length === 0 && opts.continuationOf !== null) {
    return null;
  }
  const [inserted] = await tx.execute<{ created_ms: number | string }>(
    sql`insert into feed_snapshots (id, user_id, arm, model_version, log_features, items, created_at)
        values (${id}::uuid, ${viewer.id}::uuid, ${arm}, ${modelVersion}, ${logFeatures},
                ${JSON.stringify(built)}::jsonb, ${now.toISOString()}::timestamptz)
        returning (extract(epoch from created_at) * 1000)::float8 as created_ms`,
    'objects',
  );
  if (inserted === undefined) {
    throw new Error('The feed_snapshots insert returned no row.');
  }
  return {
    id,
    userId: viewer.id,
    arm,
    modelVersion,
    logFeatures,
    items: built,
    createdAt: new Date(Number(inserted.created_ms)),
  };
}
