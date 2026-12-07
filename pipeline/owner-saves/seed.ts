// PIPE-owner-saves: a stored save whose item names a dataset or a form is handed, once, to the
// existing seed code (`datasets seed`, `forms seed`) from a temporary copy that is deleted after.
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { FormsSeedError, seedForm } from '../forms/collect.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';
import type { RunContext } from '../lib/runner.ts';
import { readEditionRecord } from '../sources/dataset.ts';
import { seedDataset } from '../stages/base/datasets-seed.ts';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import type { FormsLibrary } from '../stages/s12-forms.ts';
import type { BucketSave } from './store.ts';

/** The seed code a load calls; tests give other data folders or libraries. */
export type SeedDeps = {
  readonly seedDataset: typeof seedDataset;
  readonly seedForm: typeof seedForm;
  readonly loadFormsLibrary: (state: string) => Promise<FormsLibrary>;
  /** The data folder `seedDataset` reads `sources.yaml` from; the repository's by default. */
  readonly dataDir?: string;
};

export function defaultSeedDeps(): SeedDeps {
  return { seedDataset, seedForm, loadFormsLibrary: (state) => loadFormsLibrary(state) };
}

/** What the index records of a save's seed. */
export type SeedState = Pick<OwnerSaveEntry, 'seeded' | 'seed_error'>;

const NOT_SEEDED: SeedState = Object.freeze({ seeded: null, seed_error: null });
const SEED_FILE_MAX = 200;

/** A file name the seed code takes: letters, digits, dots, hyphens and underscores. */
export function seedFileName(name: string): string {
  const base = (name.trim().split('/').pop() ?? '').replace(/[^A-Za-z0-9._-]/g, '_');
  const safe = base === '' ? 'file' : /^[A-Za-z0-9_-]/.test(base) ? base : `_${base}`;
  return safe.slice(0, SEED_FILE_MAX);
}

/** Copies the save's file to a temporary folder, runs `use` on its path and deletes the folder. */
async function withLocalCopy<T>(
  ctx: RunContext,
  save: BucketSave,
  use: (path: string) => Promise<T>,
): Promise<T | null> {
  const object = await ctx.bucket.getStream(save.objectKey);
  if (object === null) {
    ctx.log.warn('owner_saves.object_missing', { key: save.objectKey });
    return null;
  }
  const dir = await mkdtemp(join(tmpdir(), 'owner-save-'));
  try {
    const path = join(dir, seedFileName(save.sidecar.name));
    await pipeline(object.body, createWriteStream(path));
    return await use(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function seedDatasetSave(
  ctx: RunContext,
  save: BucketSave,
  item: OwnerSaveItem,
  seed: { dataset: string; edition: string },
  deps: SeedDeps,
): Promise<SeedState> {
  const at = ctx.now.toISOString();
  const record = await readEditionRecord(ctx, seed.dataset, seed.edition);
  if (record !== null) {
    // An edition already stored is never overwritten: this save is in it, or it conflicts.
    const same = record.files.find((file) => file.sha256 === save.sidecar.sha256);
    if (same !== undefined) {
      return {
        seeded: { key: bucketKeys.dataset(seed.dataset, seed.edition, same.name), at },
        seed_error: null,
      };
    }
    ctx.log.warn('owner_saves.seed_conflict', { item: item.id, dataset: seed.dataset });
    return { seeded: null, seed_error: 'seed_conflict' };
  }
  const outcome = await withLocalCopy(ctx, save, (file) =>
    deps.seedDataset(
      ctx,
      { dataset: seed.dataset, edition: seed.edition, file, sourceUrl: item.url },
      deps.dataDir === undefined ? {} : { dataDir: deps.dataDir },
    ),
  );
  if (outcome === null) {
    return NOT_SEEDED;
  }
  if (outcome.exitCode === 2) {
    ctx.log.warn('owner_saves.seed_refused', { item: item.id, errorCode: 'datasets_seed.usage' });
    return { seeded: null, seed_error: 'seed_refused' };
  }
  return { seeded: { key: outcome.key, at }, seed_error: null };
}

async function seedFormSave(
  ctx: RunContext,
  save: BucketSave,
  item: OwnerSaveItem,
  state: string,
  deps: SeedDeps,
): Promise<SeedState> {
  try {
    const result = await withLocalCopy(ctx, save, (file) =>
      deps.seedForm(
        ctx,
        { file, sourceUrl: item.url, state, fetchedAt: save.sidecar.saved_at },
        () => deps.loadFormsLibrary(state),
      ),
    );
    if (result === null) {
      return NOT_SEEDED;
    }
    return {
      seeded: {
        key: bucketKeys.formsManual(state, result.sha256, 'pdf'),
        at: ctx.now.toISOString(),
      },
      seed_error: null,
    };
  } catch (error) {
    if (error instanceof FormsSeedError) {
      ctx.log.warn('owner_saves.seed_refused', { item: item.id, errorCode: error.code });
      return { seeded: null, seed_error: 'seed_refused' };
    }
    throw error;
  }
}

/**
 * Seeds a matched save whose item names a dataset or a form, unless an earlier run already seeded
 * it (`previous`). A dataset edition stored with other bytes gives `seed_conflict` and writes
 * nothing; a file the seed code refuses gives `seed_refused`, its code in the log.
 */
export async function seedSave(
  ctx: RunContext,
  save: BucketSave,
  item: OwnerSaveItem,
  previous: SeedState | null,
  deps: SeedDeps = defaultSeedDeps(),
): Promise<SeedState> {
  const seed = item.seed;
  if (seed.kind === 'none') {
    return NOT_SEEDED;
  }
  if (previous !== null && previous.seeded !== null) {
    return { seeded: previous.seeded, seed_error: null };
  }
  return seed.kind === 'dataset'
    ? seedDatasetSave(ctx, save, item, seed, deps)
    : seedFormSave(ctx, save, item, seed.state, deps);
}
