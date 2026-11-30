import { GetObjectCommand, NoSuchKey, PutObjectCommand } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { OUTBOUND_TIMEOUT_MS } from '../../lib/outbound-fetch.ts';

// L-tile-serve steps 4, 5a and 6: the tile objects in the media bucket and the count of builds.
// Bytes always travel back through the API, never as a presigned link (D-204 rule 6).

export const TILE_CONTENT_TYPE = 'application/vnd.mapbox-vector-tile';
/** The bucket objects' cache header, as the pre-warm writes it (D-204 rule 6). */
export const TILE_OBJECT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const HTTP_NOT_FOUND = 404;

function isMissingObject(error: unknown): boolean {
  if (error instanceof NoSuchKey) {
    return true;
  }
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const named = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } }; // the SDK's service error shape
  return named.name === 'NoSuchKey' || named.$metadata?.httpStatusCode === HTTP_NOT_FOUND;
}

/** The stored bytes of a tile key in the media bucket, or null when the object does not exist. */
export async function readTileObject(deps: Deps, key: string): Promise<Uint8Array | null> {
  const { client, bucket } = deps.storage.media;
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket),
    });
    if (object.Body === undefined) {
      return new Uint8Array(0);
    }
    return await object.Body.transformToByteArray();
  } catch (error) {
    if (isMissingObject(error)) {
      return null;
    }
    throw error;
  }
}

/** Writes the gzipped bytes (zero-length for the empty tile) with the object metadata the pre-warm uses. */
export async function writeTileObject(deps: Deps, key: string, gzipped: Uint8Array): Promise<void> {
  const { client, bucket } = deps.storage.media;
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: gzipped,
      ContentType: TILE_CONTENT_TYPE,
      CacheControl: TILE_OBJECT_CACHE_CONTROL,
      ...(gzipped.byteLength === 0 ? {} : { ContentEncoding: 'gzip' }),
    }),
    { abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket) },
  );
}

/** insert into usage_counters (name, period, count) values ('tiles.build.day', (now() at time zone 'utc')::date, 1) on conflict (name, period) do update set count = usage_counters.count + 1 */
export async function countTileBuild(deps: Deps): Promise<void> {
  // index: usage_counters_pkey
  await deps.db.execute(
    sql`insert into usage_counters (name, period, count) values ('tiles.build.day', (now() at time zone 'utc')::date, 1) on conflict (name, period) do update set count = usage_counters.count + 1`,
  );
}
