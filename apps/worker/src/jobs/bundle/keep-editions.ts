import { CopyObjectCommand } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { JobContext } from '../../context.ts';
import { getObjectBytes, headObject, listKeys, putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-bundle.keep: the last full edition of each day that is over is copied out of `bundles/`, whose
// folders J-cleanup.retention deletes. The manifest is copied last, so a folder that has one is whole.
// Nothing is ever deleted here.

const BUNDLES_PREFIX = 'bundles/';
/** Where the kept editions live in the `data` bucket. */
export const KEPT_EDITIONS_PREFIX = 'history/editions/';
/** The first day whose edition is kept, as a version begins. */
export const KEPT_SINCE = '20261220';
/** Boundaries have a version folder of their own and are not copied. */
const LEFT_OUT = 'geometry/';
const MANIFEST = 'manifest.json';
/** Says beside the manifest what was copied and what was not. */
const KEPT_NOTE = 'KEPT.json';
const MANIFEST_MAX_BYTES = 10_000_000;
/** The store copies a file by itself; a large one takes longer than an ordinary call. */
const COPY_TIMEOUT_MS = 300_000;
const TOUCH_MS = 30_000;

// Only what says which files the edition has: an older or newer manifest is kept as well.
const FilesSchema = z.object({
  files: z.array(z.object({ path: z.string(), bytes: z.int().min(0) })),
});

/** Name below the folder, and size. */
type Files = Map<string, number>;
type Kept = 'kept' | 'already' | 'gone';

class EditionNotWholeError extends Error {
  override readonly name = 'EditionNotWholeError';
}

/** The last loaded full edition of each UTC day from KEPT_SINCE to yesterday, oldest first. */
async function editionsToKeep(ctx: JobContext): Promise<string[]> {
  const today = ctx.now().toISOString().slice(0, 10).replaceAll('-', '');
  // index: data_bundles_version_key
  const rows = await ctx.db.execute<{ version: string }>(
    sql`select distinct on (left(version, 8)) version
        from data_bundles
        where kind = 'full' and status = 'loaded' and version ~ '^[0-9]{8}T[0-9]{6}Z-full$'
          and left(version, 8) >= ${KEPT_SINCE} and left(version, 8) < ${today}
        order by left(version, 8), version desc`,
    'objects',
  );
  return rows.map((row) => row.version);
}

async function filesUnder(ctx: JobContext, folder: string): Promise<Files> {
  const files: Files = new Map();
  for await (const { key, size } of listKeys(ctx.storage.data, folder, ctx.signal)) {
    files.set(key.slice(folder.length), size);
  }
  return files;
}

const bytesOf = (files: Files): number => [...files.values()].reduce((sum, size) => sum + size, 0);
const only = (files: Files, isWanted: (name: string) => boolean): Files =>
  new Map([...files].filter(([name]) => isWanted(name)));

/** Every file of `wanted` is in `found` with its size. */
function mustHold(found: Files, wanted: Files, message: string): void {
  for (const [name, size] of wanted) {
    if (found.get(name) !== size) {
      throw new EditionNotWholeError(message);
    }
  }
}

/** The files of the edition's own folder that its manifest names. */
async function namedFiles(ctx: JobContext, folder: string): Promise<Files> {
  const bytes = await getObjectBytes(
    ctx.storage.data,
    `${folder}${MANIFEST}`,
    MANIFEST_MAX_BYTES,
    ctx.signal,
  );
  const { files } = FilesSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  return new Map(
    files
      .filter(({ path }) => !path.startsWith('../'))
      .map(({ path, bytes: size }) => [path, size]),
  );
}

async function copyInStore(ctx: JobContext, from: string, to: string): Promise<void> {
  const { client, bucket } = ctx.storage.data;
  const source = `${bucket}/${from}`.split('/').map(encodeURIComponent).join('/');
  await client.send(new CopyObjectCommand({ Bucket: bucket, CopySource: source, Key: to }), {
    abortSignal: AbortSignal.any([ctx.signal, AbortSignal.timeout(COPY_TIMEOUT_MS)]),
  });
}

async function keepEdition(ctx: JobContext, version: string): Promise<Kept> {
  const from = `${BUNDLES_PREFIX}${version}/`;
  const to = `${KEPT_EDITIONS_PREFIX}${version}/`;
  if ((await headObject(ctx.storage.data, `${to}${MANIFEST}`, ctx.signal)) !== null) {
    return 'already';
  }
  const all = await filesUnder(ctx, from);
  if (all.size === 0) {
    return 'gone';
  }
  const isLeftOut = (name: string): boolean => name.startsWith(LEFT_OUT);
  const source = only(all, (name) => name !== MANIFEST && !isLeftOut(name));
  const leftOut = only(all, isLeftOut);
  const named = only(await namedFiles(ctx, from), (name) => !isLeftOut(name));
  mustHold(source, named, 'The edition lacks files its manifest names.');

  // What an earlier run has copied whole stays.
  const before = await filesUnder(ctx, to);
  for (const [name, size] of source) {
    if (before.get(name) !== size) {
      await copyInStore(ctx, `${from}${name}`, `${to}${name}`);
      await ctx.touch();
    }
  }
  const copied = only(await filesUnder(ctx, to), (name) => name !== KEPT_NOTE);
  mustHold(copied, source, 'The copy differs from the edition.');
  if (copied.size !== source.size) {
    throw new EditionNotWholeError('The copy differs from the edition.');
  }

  const note = {
    version,
    kept: { objects: source.size, bytes: bytesOf(source) },
    left_out: { folder: LEFT_OUT, objects: leftOut.size, bytes: bytesOf(leftOut) },
  };
  await putObject(
    ctx.storage.data,
    `${to}${KEPT_NOTE}`,
    new TextEncoder().encode(`${JSON.stringify(note)}\n`),
    { contentType: 'application/json' },
    ctx.signal,
  );
  await copyInStore(ctx, `${from}${MANIFEST}`, `${to}${MANIFEST}`);
  ctx.log.info('bundle.edition_kept', { version, ...note.kept });
  return 'kept';
}

/** Keeps what is not kept yet. One edition that fails keeps nothing back of the others. */
export async function keepEditions(ctx: JobContext): Promise<Record<Kept | 'failed', number>> {
  const counts = { kept: 0, already: 0, gone: 0, failed: 0 };
  for (const version of await editionsToKeep(ctx)) {
    try {
      const result = await keepEdition(ctx, version);
      counts[result] += 1;
      if (result === 'gone') {
        ctx.log.warn('bundle.edition_gone', { version });
      }
    } catch (error) {
      ctx.signal.throwIfAborted();
      counts.failed += 1;
      ctx.log.warn('bundle.edition_not_kept', { version, errorClass: errorClassOf(error) });
    }
    await ctx.touch();
  }
  ctx.log.info('bundle.editions_kept', counts);
  return counts;
}

/** Once a day, and again after a failure: an edition that could not be kept fails the run. */
export const bundleKeep: JobDefinition<'bundle.keep'> = {
  name: 'bundle.keep',
  queue: QUEUE_OPTIONS['bundle.keep'].queue,
  work: QUEUE_OPTIONS['bundle.keep'].work,
  async handle(_payload, ctx) {
    const timer = setInterval(() => {
      // A failed heartbeat is not this job's failure; pg-boss decides when a job has gone quiet.
      ctx.touch().catch(() => undefined);
    }, TOUCH_MS);
    try {
      const { failed } = await keepEditions(ctx);
      if (failed > 0) {
        throw new EditionNotWholeError('Not every edition could be kept.');
      }
    } finally {
      clearInterval(timer);
    }
  },
};
