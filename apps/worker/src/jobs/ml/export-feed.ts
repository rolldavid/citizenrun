import { FEED_FEATURE_NAMES } from '@citizenrun/shared';
import { exportGroupId } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { EXPORT_BATCH, afterExportBatch } from './export-writer.ts';
import type { NdjsonGzWriter } from './export-writer.ts';

// The feed file of J-ml.export: one line per logged item of the last 180 days that was seen, for
// active users with personalisation on, with the labels of L-feed-labels. Users, snapshots and
// sessions appear only as group ids under the run's key; the item itself never appears (INV-08).

const DAY_MS = 24 * 60 * 60 * 1000;
/** The days of feature log one export covers (J-ml.export). */
export const EXPORT_WINDOW_DAYS = 180; // J-ml.export
/** Labels are read from the events of the 7 days after the snapshot (L-feed-labels). */
const LABEL_WINDOW = '7 days'; // L-feed-labels

type FeatureRow = {
  snapshotId: string;
  itemKey: string;
  userId: string;
  arm: string;
  modelVersion: string | null;
  features: unknown;
  createdAt: string; // the stored instant as text, so it goes back to the database unchanged
  day: string;
};

type Outcome = {
  snapshotId: string;
  itemKey: string;
  sessionId: string | null;
  cardType: string;
  position: number | null;
  explore: boolean;
  engage: boolean;
  deep: boolean;
  hide: boolean;
  dwellMs: number | null;
};

// The first instant of each UTC month from the month of `from` to the month of `to`, with the
// first instant of the month after it.
function monthsBetween(from: Date, to: Date): { start: Date; end: Date; suffix: string }[] {
  const months: { start: Date; end: Date; suffix: string }[] = [];
  let year = from.getUTCFullYear();
  let month = from.getUTCMonth();
  const lastYear = to.getUTCFullYear();
  const lastMonth = to.getUTCMonth();
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    months.push({
      start: new Date(Date.UTC(year, month, 1)),
      end: new Date(Date.UTC(year, month + 1, 1)),
      suffix: `${String(year).padStart(4, '0')}${String(month + 1).padStart(2, '0')}`,
    });
    month += 1;
    if (month === 12) {
      month = 0;
      year += 1;
    }
  }
  return months;
}

async function partitionExists(ctx: JobContext, suffix: string): Promise<boolean> {
  const rows = await ctx.db.execute<{ found: boolean }>(
    sql`select to_regclass(${'feed_features_' + suffix}::text) is not null as found`,
    'objects',
  );
  return rows[0]?.found === true;
}

// The next feature rows of one month after the key `after`, in key order.
async function featureRows(
  ctx: JobContext,
  from: Date,
  to: Date,
  after: { snapshotId: string; itemKey: string } | null,
): Promise<FeatureRow[]> {
  // index: feed_features_pkey
  return ctx.db.execute<FeatureRow>(
    sql`select snapshot_id as "snapshotId", item_key as "itemKey", user_id as "userId", arm,
               model_version as "modelVersion", features, created_at::text as "createdAt",
               to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day
        from feed_features
        where created_at >= ${from.toISOString()}::timestamptz
          and created_at < ${to.toISOString()}::timestamptz
          and (${after?.snapshotId ?? null}::uuid is null
               or (snapshot_id, item_key) > (${after?.snapshotId ?? null}::uuid, ${after?.itemKey ?? null}::text))
        order by snapshot_id, item_key
        limit ${EXPORT_BATCH}::int`,
    'objects',
  );
}

// The users of the batch who are active with personalisation on (J-ml.export).
async function exportableUsers(ctx: JobContext, ids: readonly string[]): Promise<Set<string>> {
  // index: users_pkey
  const rows = await ctx.db.execute<{ id: string }>(
    sql`select id from users
        where id = any(${sql.param(ids)}::uuid[]) and status = 'active' and personalize`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

// For each row with an impression in the 7 days after its snapshot: the first impression's
// session, card type, position and explore flag, and the labels of L-feed-labels.
async function outcomes(
  ctx: JobContext,
  rows: readonly FeatureRow[],
): Promise<Map<string, Outcome>> {
  if (rows.length === 0) {
    return new Map();
  }
  // index: feed_events_user (user_id, created_at)
  const found = await ctx.db.execute<Outcome>(
    sql`select k.snapshot_id as "snapshotId", k.item_key as "itemKey",
               (array_agg(e.session_id order by e.created_at, e.id) filter (where e.event = 'impression'))[1] as "sessionId",
               (array_agg(e.card_type order by e.created_at, e.id) filter (where e.event = 'impression'))[1] as "cardType",
               (array_agg(e.position order by e.created_at, e.id) filter (where e.event = 'impression'))[1] as position,
               (array_agg(e.explore order by e.created_at, e.id) filter (where e.event = 'impression'))[1] as explore,
               bool_or(e.event in ('open', 'like', 'comment')) as engage,
               bool_or(e.event in ('follow', 'bookmark', 'run', 'repost', 'share', 'help')) as deep,
               bool_or(e.event = 'hide') as hide,
               max(e.value) filter (where e.event = 'dwell') as "dwellMs"
        from unnest(${sql.param(rows.map((row) => row.snapshotId))}::uuid[],
                    ${sql.param(rows.map((row) => row.itemKey))}::text[],
                    ${sql.param(rows.map((row) => row.userId))}::uuid[],
                    ${sql.param(rows.map((row) => row.createdAt))}::timestamptz[])
             as k(snapshot_id, item_key, user_id, created_at)
        join feed_events e
          on e.user_id = k.user_id and e.snapshot_id = k.snapshot_id and e.item_key = k.item_key
         and e.created_at >= k.created_at
         and e.created_at < k.created_at + ${LABEL_WINDOW}::interval
        group by k.snapshot_id, k.item_key
        having bool_or(e.event = 'impression')`,
    'objects',
  );
  return new Map(found.map((row) => [`${row.snapshotId}|${row.itemKey}`, row]));
}

/**
 * The served features of a row: only the names of FEED_FEATURE_NAMES whose value is a finite
 * number, in that order. Anything else in the stored object is dropped, so a stray text value never
 * reaches a file (INV-08).
 */
export function servedFeatures(stored: unknown): Record<string, number> {
  const served: Record<string, number> = {};
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return served;
  }
  const values = new Map<string, unknown>(Object.entries(stored));
  for (const name of FEED_FEATURE_NAMES) {
    const value = values.get(name);
    if (typeof value === 'number' && Number.isFinite(value)) {
      served[name] = value;
    }
  }
  return served;
}

/**
 * Writes `feed.ndjson.gz`: walks the feature log month by month from 180 days before `ctx.now()`
 * (a month with no partition is skipped), keyset-paged by snapshot and item, keeps the rows of
 * active personalised users that have an impression, and writes one line each with group ids under
 * `groupKey`. Returns the number of lines.
 */
export async function writeFeedFile(
  ctx: JobContext,
  writer: NdjsonGzWriter,
  groupKey: Uint8Array,
): Promise<number> {
  const now = ctx.now();
  const windowStart = new Date(now.getTime() - EXPORT_WINDOW_DAYS * DAY_MS);
  let lines = 0;
  for (const month of monthsBetween(windowStart, now)) {
    if (!(await partitionExists(ctx, month.suffix))) {
      continue;
    }
    const from = month.start > windowStart ? month.start : windowStart;
    let after: { snapshotId: string; itemKey: string } | null = null;
    for (;;) {
      const rows = await featureRows(ctx, from, month.end, after);
      if (rows.length === 0) {
        break;
      }
      const users = await exportableUsers(ctx, [...new Set(rows.map((row) => row.userId))]);
      const kept = rows.filter((row) => users.has(row.userId));
      const seen = await outcomes(ctx, kept);
      for (const row of kept) {
        const outcome = seen.get(`${row.snapshotId}|${row.itemKey}`);
        if (outcome === undefined) {
          continue;
        }
        await writer.write({
          group: exportGroupId(groupKey, row.userId),
          snapshot: exportGroupId(groupKey, row.snapshotId),
          session: outcome.sessionId === null ? null : exportGroupId(groupKey, outcome.sessionId),
          day: row.day,
          card_type: outcome.cardType,
          arm: row.arm,
          model_version: row.modelVersion,
          explore: outcome.explore,
          position: outcome.position,
          features: servedFeatures(row.features),
          engage: outcome.engage ? 1 : 0,
          deep: outcome.deep ? 1 : 0,
          hide: outcome.hide ? 1 : 0,
          dwell_ms: outcome.dwellMs,
        });
        lines += 1;
      }
      const last = rows[rows.length - 1];
      after = last === undefined ? null : { snapshotId: last.snapshotId, itemKey: last.itemKey };
      await afterExportBatch(ctx);
      if (rows.length < EXPORT_BATCH) {
        break;
      }
    }
  }
  return lines;
}
