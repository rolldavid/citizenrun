// PIPE-owner-saves: `owner-saves load --from dir|bucket` and `owner-saves list`. The folder's
// matched files are stored once, every stored save is matched to its item (ruling R4) and seeded
// where the item says so, and the index records what was received and loaded. Unmatched files are
// listed, never stored.
import type { OwnerSaveEntry, OwnerSavesIndex } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';
import { addRunCounts } from '../lib/run-record.ts';
import type { RunContext } from '../lib/runner.ts';
import { buildOwnerSavesIndex, readOwnerSavesIndex, writeOwnerSavesIndex } from './index-file.ts';
import type { UnmatchedLocal } from './index-file.ts';
import { extOf, matchSave } from './match.ts';
import { scanOwnerFolder } from './scan.ts';
import { defaultSeedDeps, seedSave } from './seed.ts';
import type { SeedDeps, SeedState } from './seed.ts';
import {
  OWNER_SAVES_RUN_MAX_BYTES,
  listBucketSaves,
  storeBudget,
  storeLocalSave,
} from './store.ts';
import type { BucketSave } from './store.ts';

export type LoadSource = 'dir' | 'bucket';

export type LoadCounts = {
  /** Files of the owner's folder read (`--from dir`). */
  files_seen: number;
  files_matched: number;
  /** Matched files stored by this run. */
  files_stored: number;
  /** Matched files already stored by an earlier run. */
  files_present: number;
  /** Matched files left for the next run by the byte cap. */
  files_waiting: number;
  files_unmatched: number;
  /** Stored saves in the index. */
  saves: number;
  saves_matched: number;
  /** Saves seeded by this run. */
  saves_seeded: number;
  seed_conflicts: number;
  seed_refused: number;
  saves_new: number;
};

export type LoadOptions = {
  readonly from: LoadSource;
  /** The owner's folder; required for `dir`. */
  readonly dir: string | null;
  readonly items: readonly OwnerSaveItem[];
  /** The most bytes this run stores from the folder. */
  readonly cap?: number;
  readonly seed?: SeedDeps;
  /** The repository root the folder must lie outside of; tests give another. */
  readonly repo?: string;
};

/** The longest name a sidecar holds; a longer file is listed as unmatched. */
const SIDECAR_NAME_MAX = 200;
/** The longest name the index lists for an unmatched file. */
const UNMATCHED_NAME_MAX = 400;

function emptyCounts(): LoadCounts {
  return {
    files_seen: 0,
    files_matched: 0,
    files_stored: 0,
    files_present: 0,
    files_waiting: 0,
    files_unmatched: 0,
    saves: 0,
    saves_matched: 0,
    saves_seeded: 0,
    seed_conflicts: 0,
    seed_refused: 0,
    saves_new: 0,
  };
}

const groupOf = (save: { folder: string; save_id: string }) => `${save.folder}/${save.save_id}`;

/** Reads the folder and stores its matched files; returns the unmatched ones and what it stored. */
async function loadFolder(
  ctx: RunContext,
  opts: LoadOptions & { dir: string },
  counts: LoadCounts,
): Promise<{ unmatched: UnmatchedLocal[]; stored: BucketSave[] }> {
  const files = await scanOwnerFolder(opts.dir, opts.repo === undefined ? {} : { repo: opts.repo });
  const budget = storeBudget(opts.cap ?? OWNER_SAVES_RUN_MAX_BYTES);
  const unmatched: UnmatchedLocal[] = [];
  const stored: BucketSave[] = [];
  for (const file of files) {
    counts.files_seen += 1;
    const item =
      file.name.length <= SIDECAR_NAME_MAX && file.bytes > 0
        ? matchSave(file.folder, file.name, opts.items)
        : null;
    if (item === null) {
      counts.files_unmatched += 1;
      unmatched.push({
        folder: file.folder,
        name: file.name.slice(0, UNMATCHED_NAME_MAX),
        bytes: file.bytes,
      });
      continue;
    }
    counts.files_matched += 1;
    const result = await storeLocalSave(ctx, file, budget);
    if (result.status === 'waiting') {
      counts.files_waiting += 1;
      continue;
    }
    if (result.status === 'present') {
      counts.files_present += 1;
      continue;
    }
    counts.files_stored += 1;
    stored.push({
      sidecar: result.sidecar,
      objectKey: bucketKeys.ownerSave(
        result.sidecar.folder,
        result.sidecar.save_id,
        extOf(result.sidecar.name),
      ),
    });
  }
  return { unmatched, stored };
}

/**
 * `owner-saves load`: with `dir`, stores the folder's matched files and lists the rest; then, for
 * both sources, matches and seeds every stored save and writes the index. A dry run writes nothing,
 * and a save it would have stored is indexed but not seeded.
 */
export async function runOwnerSavesLoad(
  ctx: RunContext,
  opts: LoadOptions,
): Promise<{ index: OwnerSavesIndex; counts: LoadCounts }> {
  const counts = emptyCounts();
  const previous = await readOwnerSavesIndex(ctx);
  let unmatched: UnmatchedLocal[];
  let storedNow: BucketSave[] = [];
  if (opts.from === 'dir') {
    if (opts.dir === null) {
      throw new Error('owner-saves load --from dir needs the folder');
    }
    const folder = await loadFolder(ctx, { ...opts, dir: opts.dir }, counts);
    unmatched = folder.unmatched;
    storedNow = folder.stored;
  } else {
    // The bucket holds no local listing: the last folder run's unmatched files stay listed.
    unmatched = [...(previous?.unmatched_local ?? [])];
  }
  const saves = await listBucketSaves(ctx);
  const listed = new Set(saves.map((save) => groupOf(save.sidecar)));
  // In a dry run the files stored above are not in the bucket: they are indexed, never seeded.
  const unwritten = new Set<string>();
  for (const save of storedNow) {
    if (!listed.has(groupOf(save.sidecar))) {
      unwritten.add(groupOf(save.sidecar));
      saves.push(save);
    }
  }
  const before = new Map((previous?.saves ?? []).map((save) => [groupOf(save), save]));
  const seedDeps = opts.seed ?? defaultSeedDeps();
  const entries: OwnerSaveEntry[] = [];
  for (const save of saves) {
    const item = matchSave(save.sidecar.folder, save.sidecar.name, opts.items);
    const earlier = before.get(groupOf(save.sidecar)) ?? null;
    let seed: SeedState = { seeded: null, seed_error: null };
    if (item !== null && !unwritten.has(groupOf(save.sidecar))) {
      seed = await seedSave(ctx, save, item, earlier, seedDeps);
      if (seed.seeded !== null && (earlier === null || earlier.seeded === null)) {
        counts.saves_seeded += 1;
      }
      if (seed.seed_error === 'seed_conflict') {
        counts.seed_conflicts += 1;
      } else if (seed.seed_error === 'seed_refused') {
        counts.seed_refused += 1;
      }
    }
    if (item !== null) {
      counts.saves_matched += 1;
    }
    entries.push({ ...save.sidecar, item_id: item?.id ?? null, ...seed });
  }
  const index = buildOwnerSavesIndex({ now: ctx.now, previous, saves: entries, unmatched });
  counts.saves = index.saves.length;
  counts.saves_new = index.new_since_previous;
  await writeOwnerSavesIndex(ctx, index);
  addRunCounts(counts);
  ctx.log.info('owner_saves.load', { from: opts.from, ...counts });
  return { index, counts };
}

/** The line `owner-saves load` prints. */
export function loadLine(counts: LoadCounts): string {
  return [
    `files seen ${String(counts.files_seen)}`,
    `matched ${String(counts.files_matched)}`,
    `stored ${String(counts.files_stored)}`,
    `already stored ${String(counts.files_present)}`,
    `waiting ${String(counts.files_waiting)}`,
    `unmatched ${String(counts.files_unmatched)}`,
    `saves ${String(counts.saves)}`,
    `seeded ${String(counts.saves_seeded)}`,
    `conflicts ${String(counts.seed_conflicts)}`,
    `refused ${String(counts.seed_refused)}`,
  ].join(', ');
}

/**
 * What `owner-saves list` prints: the index's counts, then per folder the matched item ids and the
 * unmatched names. Null when no load has written an index.
 */
export function listLines(index: OwnerSavesIndex | null): string[] {
  if (index === null) {
    return ['no owner-saves index yet: run owner-saves load'];
  }
  const matched = index.saves.filter((save) => save.item_id !== null);
  const lines = [
    `index of ${index.generated_at}: ${String(index.saves.length)} saves, ${String(matched.length)} matched, ` +
      `${String(index.saves.filter((save) => save.seeded !== null).length)} seeded, ` +
      `${String(index.unmatched_local.length)} unmatched local files, ` +
      `${String(index.new_since_previous)} new since the previous load`,
  ];
  const folders = new Map<string, { items: Set<string>; unmatched: string[] }>();
  const folderOf = (name: string) => {
    let entry = folders.get(name);
    if (entry === undefined) {
      entry = { items: new Set(), unmatched: [] };
      folders.set(name, entry);
    }
    return entry;
  };
  for (const save of index.saves) {
    if (save.item_id !== null) {
      folderOf(save.folder).items.add(save.item_id);
    }
  }
  for (const file of index.unmatched_local) {
    folderOf(file.folder).unmatched.push(file.name);
  }
  for (const [folder, entry] of [...folders].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    lines.push(`${folder}/`);
    if (entry.items.size > 0) {
      lines.push(`  items: ${[...entry.items].sort().join(', ')}`);
    }
    for (const name of entry.unmatched) {
      lines.push(`  unmatched: ${JSON.stringify(name)}`);
    }
  }
  return lines;
}
