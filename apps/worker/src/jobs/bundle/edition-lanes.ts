import { createHash } from 'node:crypto';
import { engineQuiet, readDataEngine } from '@citizenrun/db';
import { bucketReader } from '@citizenrun/db/bundle';
import { EDITION_LANES, lanesOf } from '@citizenrun/shared';
import type { EditionLane } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { dataBucketClient } from './io.ts';

// The record of an edition by lane, and the alarm of each lane (D-1135). A data_bundles row says when
// an edition was published, when its load began, when its rows were put in place or what refused them,
// and, in `lanes`, what each lane of it brings: which files, as one hash, and from how old a source.

/** Hours after its publication within which a changed lane is to be live. */
export const LANE_LATE_HOURS = 3;

/** Hours since the newest full edition was written before alerting with `no_edition`. */
export const FULL_EDITION_MAX_AGE_HOURS = 30;

const HOUR_MS = 3_600_000;
const LANE_ALERT_SECONDS = 86_400; // J-ops.alert: lane_late

type RecordedLanes = Partial<Record<string, { files: string; oldest_source: string | null }>>;

/** The lanes of an edition from its manifest; null when that cannot be read. */
async function readLanes(
  ctx: JobContext,
  row: { version: string; kind: string },
): Promise<RecordedLanes | null> {
  const reader = bucketReader(
    dataBucketClient(ctx.storage.data),
    `bundles/${row.version}/manifest.json`,
  );
  try {
    const manifest =
      row.kind === 'money' || row.kind === 'records'
        ? await reader.readKindManifest('manifest.json')
        : await reader.readManifest('manifest.json');
    return Object.fromEntries(
      [...lanesOf(manifest)].map(([lane, content]) => [
        lane,
        {
          files: createHash('md5').update(content.files).digest('hex'),
          oldest_source: content.oldestSource,
        },
      ]),
    );
  } catch {
    // The load reads the manifest next and settles an edition without a good one.
    return null;
  }
}

/** Writes that the load of an edition begins, and what the edition brings. */
export async function recordLoadStart(
  ctx: JobContext,
  row: { id: string; version: string; kind: string },
): Promise<void> {
  const lanes = await readLanes(ctx, row);
  // index: data_bundles_pkey
  await ctx.db.execute(
    sql`update data_bundles
        set load_started_at = ${ctx.now().toISOString()}::timestamptz,
            lanes = coalesce(${lanes === null ? null : JSON.stringify(lanes)}::jsonb, lanes)
        where id = ${row.id}::uuid`,
  );
}

export type EditionRow = {
  version: string;
  kind: string;
  status: string;
  /** Whether its rows are in place, whatever its status. */
  placed: boolean;
  /** Whether its filings were matched, which is what makes a filing live. */
  matched: boolean;
  published_ms: number;
  started: boolean;
  /** The first failed gate but the match's `withdrawal:<ST>`, which stops a state, not an edition. */
  failed_gate: string | null;
  hold: string | null;
  lanes: RecordedLanes | null;
};

export type LateLane = {
  readonly lane: EditionLane;
  /** Whole hours since the first change of the lane that is not live was published. */
  readonly hours: number;
  /** The newest edition that brings the lane, and what keeps it from being live. */
  readonly version: string;
  readonly reason: string;
};

const LANE_KINDS: Readonly<Record<EditionLane, readonly string[]>> = {
  calendar: ['full'],
  people: ['full'],
  results: ['full'],
  filings: ['full', 'filings'],
  records: ['records'],
  money: ['money'],
};

const isLive = (row: EditionRow, lane: EditionLane): boolean =>
  row.placed && (lane !== 'filings' || row.matched);

/** Whether a person decided that the edition stays out: a revert, or a rejection that no gate made. */
const isDecided = (row: EditionRow): boolean =>
  row.status === 'reverted' || (row.status === 'rejected' && row.failed_gate === null);

function reasonOf(row: EditionRow): string {
  switch (row.status) {
    case 'rejected':
      return `rejected by ${row.failed_gate ?? 'a gate'}`;
    case 'held':
      return `held by ${row.hold ?? 'a threshold'}`;
    case 'loaded':
      return 'its filings are not matched';
    default:
      return row.started ? 'its load has not finished' : 'its load has not started';
  }
}

/**
 * The lanes with a change that is not live LANE_LATE_HOURS after it was published. A lane is behind
 * when the newest edition that brings it is newer than the live one and has other files; its age is
 * that of the first such edition, so that one refused edition after another does not start it anew.
 * What a person decided about an edition settles it and the ones before it. While the newest edition
 * is loading there is nothing to say yet, unless that edition or one before it that is not live has
 * been loading for more than LANE_LATE_HOURS: a load that hangs is not a load to wait for.
 */
export function lateLanes(rows: readonly EditionRow[], now: Date): LateLane[] {
  const sorted = [...rows].sort((a, b) => (a.version < b.version ? -1 : 1));
  return EDITION_LANES.flatMap((lane) => {
    // An edition whose manifest was never read may bring any lane of its kind.
    const editions = sorted.filter(
      (row) =>
        LANE_KINDS[lane].includes(row.kind) &&
        (row.lanes === null || row.lanes[lane] !== undefined),
    );
    const live = editions.findLast((row) => isLive(row, lane))?.lanes?.[lane]?.files;
    const settled = editions.findLastIndex((row) => isLive(row, lane) || isDecided(row));
    const changed = editions
      .slice(settled + 1)
      .filter((row) => live === undefined || row.lanes?.[lane]?.files !== live);
    const newest = editions.at(-1);
    const first = changed[0];
    if (first === undefined || newest === undefined || changed.at(-1) !== newest) {
      return [];
    }
    const isLate = (row: EditionRow): boolean =>
      now.getTime() - row.published_ms > LANE_LATE_HOURS * HOUR_MS;
    const hangs = changed.some((row) => row.status === 'loading' && isLate(row));
    if (newest.status === 'loading' && !hangs) {
      return [];
    }
    const behindMs = now.getTime() - first.published_ms;
    return isLate(first)
      ? [
          {
            lane,
            hours: Math.floor(behindMs / HOUR_MS),
            version: newest.version,
            reason: reasonOf(newest),
          },
        ]
      : [];
  });
}

export type FullEditionMissingAlarm = {
  /** Whole hours since the newest full edition was written (`published_at`). */
  readonly hours: number;
  readonly version: string;
  readonly reason: 'no_edition';
};

/**
 * Checks whether the newest written full edition is older than FULL_EDITION_MAX_AGE_HOURS (30h),
 * measuring from its write timestamp (`published_ms`) rather than load completion time so a slow
 * load never triggers a false alarm.
 */
export function fullEditionAgeAlarm(
  rows: readonly EditionRow[],
  now: Date,
): FullEditionMissingAlarm | null {
  let newest: EditionRow | null = null;
  for (const row of rows) {
    if (row.kind !== 'full') continue;
    if (
      newest === null ||
      row.published_ms > newest.published_ms ||
      (row.published_ms === newest.published_ms && row.version > newest.version)
    ) {
      newest = row;
    }
  }
  if (newest === null) return null;
  const ageMs = now.getTime() - newest.published_ms;
  if (ageMs <= FULL_EDITION_MAX_AGE_HOURS * HOUR_MS) return null;
  return {
    hours: Math.floor(ageMs / HOUR_MS),
    version: newest.version,
    reason: 'no_edition',
  };
}

/** Raises `lane_late` for each lane that is behind, once a day for a lane. */
export async function checkLanes(ctx: JobContext): Promise<void> {
  // index: data_bundles_version_key. The editions from the live one of each kind on; sample versions
  // left out (D-458). A row from before published_at was inserted minutes after its publication.
  const rows = await ctx.db.execute<EditionRow>(
    sql`with live as (
          select kind, max(version) as version from data_bundles
          where loaded_at is not null and version not like 'sample-%'
            and (kind not in ('full', 'filings') or jsonb_typeof(stats -> 'matched_at') = 'string')
          group by kind)
        select b.version, b.kind, b.status, b.loaded_at is not null as placed,
               coalesce(jsonb_typeof(b.stats -> 'matched_at') = 'string', false) as matched,
               (extract(epoch from coalesce(b.published_at, b.loaded_at, b.created_at)) * 1000)::float8 as published_ms,
               b.load_started_at is not null as started,
               jsonb_path_query_first(b.stats, '$.gates[*] ? (@.passed == false && !(@.name starts with "withdrawal:")).name') #>> '{}' as failed_gate,
               b.stats #>> '{holds,0}' as hold, b.lanes
        from data_bundles b left join live l on l.kind = b.kind
        where b.version not like 'sample-%' and (l.version is null or b.version >= l.version)`,
    'objects',
  );
  const now = ctx.now();
  for (const { lane, hours, version, reason } of lateLanes(rows, now)) {
    const sent = await ctx.enqueue(
      'ops.alert',
      { kind: 'lane_late', values: { lane, hoursSince: hours, version, reason } },
      { throttle: { seconds: LANE_ALERT_SECONDS, key: `lane_late:${lane}` } },
    );
    // A throttled send returns null: the lane was told of already, so nothing is logged either.
    if (sent !== null) {
      ctx.log.warn('bundle.lane_late', { lane, hours, version, reason });
    }
  }
  const missingFull = fullEditionAgeAlarm(rows, now);
  // While the engine is off, no edition is written, and nobody waits for one.
  if (missingFull !== null && !engineQuiet(await readDataEngine(ctx.db), now)) {
    const sent = await ctx.enqueue(
      'ops.alert',
      {
        kind: 'lane_late',
        values: {
          lane: 'full',
          hoursSince: missingFull.hours,
          version: missingFull.version,
          reason: missingFull.reason,
        },
      },
      { throttle: { seconds: LANE_ALERT_SECONDS, key: 'lane_late:full:no_edition' } },
    );
    if (sent !== null) {
      ctx.log.warn('bundle.full_edition_stale', {
        hours: missingFull.hours,
        version: missingFull.version,
        reason: missingFull.reason,
      });
    }
  }
}
