import { fileURLToPath } from 'node:url';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import type { Db } from '../../client.ts';
import { createMediaAssetWriter } from '../../bundle/assets.ts';
import type { MediaObjectStore } from '../../bundle/assets.ts';
import { insertLoadingBundle, loadBundle } from '../../bundle/load.ts';
import type { LoadResult } from '../../bundle/load.ts';
import { matchFilings } from '../../bundle/match.ts';
import { diskReader } from '../../bundle/reader.ts';
import { firstFailedGate } from '../../bundle/stats.ts';
import type { Enqueue } from '../../queue/enqueue.ts';
import type { SeedContext, SeedStep } from '../index.ts';
import { SeedError } from '../step.ts';

// Seed step 020-sample-bundle: the committed two-state sample loaded through the loader that
// J-bundle.load runs, with approved: true, then its staged filings matched through the core that
// J-filings.match runs, also with approved: true. The loader and the match open their own
// transactions, so this step gets the runner's connection and no surrounding transaction.

/** The committed sample's full manifest (B-sample). */
export const SAMPLE_MANIFEST_PATH: string = fileURLToPath(
  new URL('../sample-bundle/full/manifest.json', import.meta.url),
);

/** The root manifest's path as the loader reads it: relative to the reader's folder. */
const ROOT_MANIFEST = 'manifest.json';

function isMissing(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === 'NoSuchKey' || error.name === 'NotFound') {
    return true;
  }
  const metadata: unknown = '$metadata' in error ? error.$metadata : null;
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    'httpStatusCode' in metadata &&
    metadata.httpStatusCode === 404
  );
}

/** The seed's media bucket as the load core's MediaObjectStore: HeadObject, GetObject, PutObject. */
export function seedMediaStore(media: SeedContext['media']): MediaObjectStore {
  const { client, bucket } = media;
  return {
    async exists(key) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        if (isMissing(error)) {
          return false;
        }
        throw error;
      }
    },
    async get(key) {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (result.Body === undefined) {
        throw new SeedError('A media object has no body.');
      }
      return result.Body.transformToByteArray();
    },
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
  };
}

/**
 * The seed's enqueue without notify.event: every other job is forwarded, a notify.event job is
 * dropped. Seed rows are dated to the anchor, and a new_candidacy fan-out 30 minutes after a seed
 * would write notifications outside the seed; step 040-declarations writes the seeded ones.
 */
export function withoutNotifyEvents(enqueue: Enqueue): Enqueue {
  return (name, payload, options) =>
    name === 'notify.event' ? Promise.resolve(null) : enqueue(name, payload, options);
}

/**
 * Matches the loaded sample's staged filings and certified results (PIPE-filing-match) with
 * approved: true: the new-candidacy hold guards live loads, and the sample's first load would
 * always cross it. A bundle whose stats already carry matched_at is left alone.
 */
async function matchSampleFilings(
  db: Db,
  ctx: SeedContext,
  bundleId: string,
  version: string,
): Promise<void> {
  const result = await matchFilings(db, bundleId, {
    approved: true,
    now: ctx.anchor,
    enqueue: withoutNotifyEvents(ctx.enqueue),
    log: ctx.log,
  });
  ctx.log.info('seed.sample_match', {
    version,
    status: result.status,
    failedGates: result.failedGates.length,
    ...result.match,
  });
  if (result.status !== 'matched') {
    throw new SeedError(`sample filings ended ${result.status}`);
  }
}

/**
 * Loads the sample whose full manifest is at `manifestPath`, then matches its filings. A version
 * already `loaded` and matched returns 'already_loaded' and writes nothing; one loaded but not yet
 * matched is matched and returns 'already_loaded'; a row in any other status is set back to
 * `loading`; no row gets one from insertLoadingBundle. A rejected load throws SeedError naming the
 * first failed gate.
 */
export async function loadSampleBundle(
  db: Db,
  ctx: SeedContext,
  manifestPath: string = SAMPLE_MANIFEST_PATH,
): Promise<LoadResult | 'already_loaded'> {
  const reader = diskReader(manifestPath);
  const manifest = await reader.readManifest(ROOT_MANIFEST);
  if (!manifest.version.startsWith('sample-')) {
    throw new SeedError('the sample manifest is not a sample-version');
  }
  const target = await db.transaction(async (tx) => {
    const [row] = await tx.execute<{ id: string; status: string; matched: boolean }>(
      sql`select id, status, (stats ->> 'matched_at') is not null as matched
          from data_bundles where version = ${manifest.version} for update`,
      'objects',
    );
    if (row?.status === 'loaded') {
      return { id: row.id, loaded: true, matched: row.matched };
    }
    if (row !== undefined) {
      await tx.execute(sql`update data_bundles set status = 'loading' where id = ${row.id}::uuid`);
      return { id: row.id, loaded: false, matched: false };
    }
    const inserted = await insertLoadingBundle(tx, { version: manifest.version, kind: 'full' });
    if (inserted === null) {
      throw new SeedError('the sample bundle row could not be inserted');
    }
    return { id: inserted, loaded: false, matched: false };
  });
  if (target.loaded) {
    if (!target.matched) {
      await matchSampleFilings(db, ctx, target.id, manifest.version);
    }
    ctx.log.info('seed.sample', { version: manifest.version, status: 'already_loaded' });
    return 'already_loaded';
  }
  const bundleId = target.id;
  const result = await loadBundle(db, reader, ROOT_MANIFEST, {
    bundleId,
    approved: true,
    now: ctx.anchor,
    enqueue: ctx.enqueue,
    media: createMediaAssetWriter(seedMediaStore(ctx.media)),
  });
  const counts: Record<string, number> = {};
  for (const [table, count] of Object.entries(result.stats.counts)) {
    counts[table] = count.rows;
  }
  ctx.log.info('seed.sample', { version: manifest.version, status: result.status, counts });
  if (result.status === 'rejected') {
    const gate = firstFailedGate(result.stats)?.name ?? 'unknown';
    throw new SeedError(`sample bundle rejected at gate ${gate}`);
  }
  if (result.status !== 'loaded') {
    throw new SeedError(`sample bundle ended ${result.status}`);
  }
  await matchSampleFilings(db, ctx, bundleId, manifest.version);
  return result;
}

export const step: SeedStep = {
  name: '020-sample-bundle',
  ownTransactions: true,
  run: (db, ctx) => loadSampleBundle(db, ctx).then(() => undefined),
};
