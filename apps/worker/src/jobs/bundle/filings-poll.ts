import { insertLoadingBundle } from '@citizenrun/db/bundle';
import { BundlePointerSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { isMissingObject } from './io.ts';

// J-filings.poll (D-083): starts the load of a newer filings-only bundle the filings pointer
// names, so hourly lists are read within minutes of their publication.

export const FILINGS_POINTER_KEY = 'bundles/index/filings.json';
const INDEX_FILE_MAX_BYTES = 65_536; // as J-bundle.poll's index files
const FILINGS_VERSION = /^\d{8}T\d{6}Z-filings$/;

type Pointer =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'filings'; version: string; publishedAt: string };

function invalidIndexFile(ctx: JobContext): Pointer {
  // The key only: the file's bytes are never logged.
  ctx.log.warn('index_file.invalid', { objectKey: FILINGS_POINTER_KEY });
  return { kind: 'invalid' };
}

async function readPointer(ctx: JobContext): Promise<Pointer> {
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(
      ctx.storage.data,
      FILINGS_POINTER_KEY,
      INDEX_FILE_MAX_BYTES,
      ctx.signal,
    );
  } catch (error) {
    if (isMissingObject(error)) {
      return { kind: 'none' };
    }
    if (error instanceof ObjectTooLargeError) {
      return invalidIndexFile(ctx);
    }
    // A bucket error is retried.
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return invalidIndexFile(ctx);
  }
  const pointer = BundlePointerSchema.safeParse(parsed);
  if (!pointer.success) {
    return invalidIndexFile(ctx);
  }
  if (!FILINGS_VERSION.test(pointer.data.version)) {
    ctx.log.warn('bundle.pointer_invalid', { objectKey: FILINGS_POINTER_KEY });
    return { kind: 'invalid' };
  }
  return {
    kind: 'filings',
    version: pointer.data.version,
    publishedAt: pointer.data.published_at,
  };
}

/** Inserts the `loading` row and sends its load when `version` is newer than every real filings bundle. */
async function startNewer(
  ctx: JobContext,
  { version, publishedAt }: { version: string; publishedAt: string },
): Promise<boolean> {
  // index: data_bundles_version_key. A sample- version sorts above every real one (D-458).
  const [newest] = await ctx.db.execute<{ v: string | null }>(
    sql`select max(version) as v from data_bundles
        where kind = 'filings' and version not like 'sample-%'`,
    'objects',
  );
  const latest = newest?.v ?? null;
  // String order is time order; a row of any status counts.
  if (latest !== null && version <= latest) {
    return false;
  }
  const bundleId = await ctx.db.transaction(async (tx) => {
    const id = await insertLoadingBundle(tx, { version, kind: 'filings', publishedAt });
    if (id !== null) {
      await ctx.enqueue(
        'bundle.load',
        { bundleId: id, mode: 'new' },
        { tx, singletonKey: `bundle:${version}` },
      );
    }
    return id;
  });
  return bundleId !== null;
}

export const filingsPoll: JobDefinition<'filings.poll'> = {
  name: 'filings.poll',
  queue: QUEUE_OPTIONS['filings.poll'].queue,
  work: QUEUE_OPTIONS['filings.poll'].work,
  async handle(_payload, ctx) {
    const pointer = await readPointer(ctx);
    if (pointer.kind !== 'filings') {
      ctx.log.info('filings.poll.done', { pointer: pointer.kind });
      return;
    }
    const started = await startNewer(ctx, pointer);
    if (started) {
      ctx.log.info('filings.poll.done', { pointer: 'new', version: pointer.version });
    } else {
      ctx.log.info('filings.poll.done', { pointer: 'current' });
    }
  },
};
