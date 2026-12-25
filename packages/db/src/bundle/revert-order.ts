import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';

// Which bundles a revert undoes and in what order (PIPE-loader-hold-revert, J-bundle.revert). The
// rows of a load are live whenever its bundle has `loaded_at`, also when the filings match then held
// it or an admin rejected it, so a revert of an older bundle has to undo those as well.

/** A bundle whose rows are in place, with its oldest and newest undo record; null when it changed nothing. */
export type UndoBundle = {
  readonly id: string;
  readonly status: string;
  /** Undo records of it were deleted, so it cannot be undone whole. */
  readonly lost: boolean;
  readonly first: bigint | null;
  readonly last: bigint | null;
};

export type UndoPlan = {
  /** The bundles to undo, the one asked for last. */
  readonly bundles: UndoBundle[];
  /**
   * Older bundles, loaded or being loaded, that wrote after the first write to be undone: a revert
   * would take their rows. Reverting one of them undoes the asked one too.
   */
  readonly older: string[];
};

type LiveBundle = UndoBundle & { readonly firstAt: number | null; readonly loadedAt: number };

/** The first write a revert undoes: its record and its moment. */
type Start = { readonly id: bigint; readonly at: number };

function startOf(bundles: readonly LiveBundle[]): Start | null {
  let start: Start | null = null;
  for (const { first, firstAt } of bundles) {
    if (first !== null && firstAt !== null && (start === null || first < start.id)) {
      start = { id: first, at: firstAt };
    }
  }
  return start;
}

/**
 * True unless every write of the bundle came before `start`. Its last load counts as well as its
 * records: a load over the content it holds leaves no record, and still its rows are the live ones.
 */
function wroteSince(bundle: LiveBundle, start: Start): boolean {
  return (bundle.last !== null && bundle.last > start.id) || bundle.loadedAt >= start.at;
}

// A bundle `b` whose rows are in place; the seed's sample- version is no load of the kind (D-458).
const rowsInPlace = sql`b.version not like 'sample-%'
  and (b.status = 'loaded' or (b.status <> 'reverted' and b.loaded_at is not null))`;

/** wroteSince of the bundles of the kind that are not newer than the given one, by the same rule. */
async function olderSince(
  db: Db,
  bundleId: string,
  start: Start,
): Promise<{ id: string; status: string }[]> {
  // index: data_bundles_pkey; bundle_changes_pkey
  return db.execute<{ id: string; status: string }>(
    sql`select b.id, b.status from data_bundles t
        join data_bundles b on b.kind = t.kind and b.id <> t.id and b.created_at <= t.created_at
          and ${rowsInPlace}
        where t.id = ${bundleId}::uuid
          and (b.id in (select c.bundle_id from bundle_changes c where c.id > ${start.id.toString()}::bigint)
               or b.loaded_at >= ${new Date(start.at).toISOString()}::timestamptz)
        order by b.created_at, b.id`,
    'objects',
  );
}

/** The bundles `b` that `which` picks beside the given one `t`, with their spans, the newest first. */
async function liveBundles(db: Db, bundleId: string, which: SQL): Promise<LiveBundle[]> {
  // index: data_bundles_pkey; bundle_changes_bundle
  const rows = await db.execute<{
    id: string;
    status: string;
    lost: boolean;
    loaded_at: number;
    first: string | null;
    first_at: number | null;
    last: string | null;
  }>(
    sql`with picked as (
          select b.id, b.status, b.created_at, b.changes_purged_at is not null as lost,
                 coalesce(extract(epoch from b.loaded_at) * 1000, 0)::float8 as loaded_at
          from data_bundles t
          join data_bundles b on ${which}
          where t.id = ${bundleId}::uuid),
        spans as (
          select c.bundle_id, min(c.id) as first, max(c.id) as last,
                 (extract(epoch from min(c.created_at)) * 1000)::float8 as first_at
          from bundle_changes c
          where c.bundle_id in (select id from picked) group by c.bundle_id)
        select p.id, p.status, p.lost, p.loaded_at,
               s.first::text as first, s.last::text as last, s.first_at
        from picked p left join spans s on s.bundle_id = p.id
        order by p.created_at desc, p.id desc`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    lost: row.lost,
    first: row.first === null ? null : BigInt(row.first),
    last: row.last === null ? null : BigInt(row.last),
    firstAt: row.first_at,
    loadedAt: row.loaded_at,
  }));
}

/** `undone` and every bundle of `live` that wrote since; each one taken in may have written earlier. */
function withLaterWriters(
  undone: readonly LiveBundle[],
  live: readonly LiveBundle[],
): readonly LiveBundle[] {
  let all = undone;
  for (;;) {
    const start = startOf(all);
    const next = live.filter(
      (bundle) =>
        all.includes(bundle) ||
        start === null ||
        (bundle.last === null && !bundle.lost) ||
        wroteSince(bundle, start),
    );
    if (next.length === all.length) {
      return all;
    }
    all = next;
  }
}

// No other way undoes these: they have no revert of their own, and a newer load stops a reload.
const TAKEN_ALONG: ReadonlySet<string> = new Set(['held', 'rejected']);

/**
 * The given bundle, last, after every bundle of its kind created later whose rows are in place, the
 * newest first. A held or rejected one that made all its writes before the first one undone is left
 * out: it is part of the state the revert restores. A held or rejected one created earlier that
 * wrote since is undone too.
 */
export async function bundlesToUndo(db: Db, bundleId: string): Promise<UndoPlan> {
  const [asked] = await liveBundles(db, bundleId, sql`b.id = t.id`);
  if (asked === undefined) {
    return { bundles: [], older: [] };
  }
  let live: readonly LiveBundle[] = [
    ...(await liveBundles(
      db,
      bundleId,
      sql`b.kind = t.kind and b.id <> t.id and b.created_at > t.created_at and ${rowsInPlace}`,
    )),
    asked,
  ];
  let undone: readonly LiveBundle[] = live.filter(
    (bundle) => bundle === asked || bundle.status === 'loaded',
  );
  let older: string[] = [];
  for (;;) {
    undone = withLaterWriters(undone, live);
    const start = startOf(undone);
    const since = start === null ? [] : await olderSince(db, bundleId, start);
    older = since.filter(({ status }) => !TAKEN_ALONG.has(status)).map(({ id }) => id);
    const known = new Set(live.map(({ id }) => id));
    const along = since.filter(({ id, status }) => TAKEN_ALONG.has(status) && !known.has(id));
    if (along.length === 0) {
      break;
    }
    const ids = sql.param(along.map(({ id }) => id));
    const taken = await liveBundles(db, bundleId, sql`b.id = any(${ids}::uuid[])`);
    live = [...live.slice(0, -1), ...taken, asked];
    undone = [...undone.slice(0, -1), ...taken, asked];
  }
  return {
    bundles: undone.map(({ id, status, lost, first, last }) => ({ id, status, lost, first, last })),
    older,
  };
}

/**
 * The groups to revert one after another, each in one transaction. Bundles that took turns writing
 * (one was loaded again after the other) share a group, where their records are undone together,
 * newest first; undone one bundle after the other, an older value would come back.
 */
export function undoGroups(bundles: readonly UndoBundle[]): string[][] {
  const unchanged = bundles.filter(({ last }) => last === null).map(({ id }) => [id]);
  const spans = bundles.flatMap(({ id, first, last }) =>
    first === null || last === null ? [] : [{ id, first, last }],
  );
  spans.sort((a, b) => (a.last < b.last ? 1 : -1));
  const groups: { ids: string[]; first: bigint }[] = [];
  for (const { id, first, last } of spans) {
    const group = groups.at(-1);
    if (group !== undefined && last > group.first) {
      group.ids.push(id);
      group.first = first < group.first ? first : group.first;
    } else {
      groups.push({ ids: [id], first });
    }
  }
  const ordered = groups.map(({ ids }) => ids);
  // The bundle asked for, given last, is always in the last group: a retry finds it `reverted` only
  // once every other one is. Groups that wrote before it join its own.
  const asked = bundles.at(-1);
  if (asked === undefined || asked.last === null) {
    return [...unchanged.slice(0, -1), ...ordered, ...unchanged.slice(-1)];
  }
  const own = ordered.findIndex((ids) => ids.includes(asked.id));
  return [...unchanged, ...ordered.slice(0, own), ordered.slice(own).flat()];
}
