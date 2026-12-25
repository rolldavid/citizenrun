import { sql } from 'drizzle-orm';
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

/**
 * The given bundle, last, after every bundle of its kind created later whose rows are in place, the
 * newest first. A held or rejected one that made all its writes before the given bundle's first one
 * is left out: it is part of the state the revert restores.
 */
export async function bundlesToUndo(db: Db, bundleId: string): Promise<UndoBundle[]> {
  // index: data_bundles_pkey; bundle_changes_bundle
  const rows = await db.execute<{
    id: string;
    status: string;
    lost: boolean;
    first: string | null;
    last: string | null;
  }>(
    sql`with undone as (
          select b.id, b.status, b.created_at, b.changes_purged_at is not null as lost
          from data_bundles t
          join data_bundles b on b.id = t.id
            or (b.kind = t.kind and b.created_at > t.created_at and b.version not like 'sample-%'
                and (b.status = 'loaded' or (b.status <> 'reverted' and b.loaded_at is not null)))
          where t.id = ${bundleId}::uuid),
        spans as (
          select c.bundle_id, min(c.id) as first, max(c.id) as last from bundle_changes c
          where c.bundle_id in (select id from undone) group by c.bundle_id)
        select u.id, u.status, u.lost, s.first::text as first, s.last::text as last
        from undone u left join spans s on s.bundle_id = u.id
        order by (u.id = ${bundleId}::uuid), u.created_at desc`,
    'objects',
  );
  const bundles = rows.map((row) => ({
    ...row,
    first: row.first === null ? null : BigInt(row.first),
    last: row.last === null ? null : BigInt(row.last),
  }));
  const start = bundles.at(-1)?.first ?? null;
  return bundles.filter(
    ({ status, lost, last }) =>
      status === 'loaded' || lost || last === null || start === null || last >= start,
  );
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
  // The bundle asked for is given last and ends the last group, also when it changed nothing: a
  // retry finds it `reverted` only once every other one is.
  const asked = bundles.at(-1);
  return asked?.last === null
    ? [...unchanged.slice(0, -1), ...ordered, [asked.id]]
    : [...unchanged, ...ordered];
}
