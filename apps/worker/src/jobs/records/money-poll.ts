import { newId } from '@citizenrun/shared';
import { KindPointerSchema } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { isMissingObject } from '../bundle/io.ts';
import { INDEX_FILE_MAX_BYTES } from '../bundle/poll.ts';
import type { JobDefinition } from '../types.ts';

// J-money.poll: starts the load of a newer `money` bundle its pointer names and raises the money
// bundle's age alarm (OPS-alert-money-bundle-age). It never reads the full pointer and never
// writes loader.json; J-bundle.poll does both.

export const MONEY_POINTER_KEY = 'bundles/index/money.json';
/** Two weekly intervals (OPS-alert-money-bundle-age). */
export const MONEY_STALE_SECONDS = 1_209_600;

const MONEY_VERSION = /^\d{8}T\d{6}Z-money$/;
const HOUR_MS = 3_600_000;
const STALE_ALERT_WINDOW_SECONDS = 86_400; // J-ops.alert: bundle_stale

type Pointer =
  { kind: 'none' } | { kind: 'invalid' } | { kind: 'money'; version: string; publishedAt: string };

function invalidIndexFile(ctx: JobContext): Pointer {
  // The key only: the file's bytes are never logged.
  ctx.log.warn('index_file.invalid', { objectKey: MONEY_POINTER_KEY });
  return { kind: 'invalid' };
}

async function readPointer(ctx: JobContext): Promise<Pointer> {
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(
      ctx.storage.data,
      MONEY_POINTER_KEY,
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
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return invalidIndexFile(ctx);
  }
  const pointer = KindPointerSchema.safeParse(parsed);
  if (!pointer.success) {
    return invalidIndexFile(ctx);
  }
  if (pointer.data.kind !== 'money' || !MONEY_VERSION.test(pointer.data.version)) {
    ctx.log.warn('bundle.pointer_invalid', { objectKey: MONEY_POINTER_KEY });
    return { kind: 'invalid' };
  }
  return {
    kind: 'money',
    version: pointer.data.version,
    publishedAt: pointer.data.published_at,
  };
}

/** Inserts the `loading` row and sends its load when `version` is newer than every real money bundle. */
async function startNewer(
  ctx: JobContext,
  { version, publishedAt }: { version: string; publishedAt: string },
): Promise<boolean> {
  // index: data_bundles_version_key. A sample- version sorts above every real one (D-458); a row
  // of any status counts, so a version undone by a reload is never loaded again (D-587).
  const [newest] = await ctx.db.execute<{ v: string | null }>(
    sql`select max(version) as v from data_bundles
        where kind = 'money' and version not like 'sample-%'`,
    'objects',
  );
  const latest = newest?.v ?? null;
  if (latest !== null && version <= latest) {
    return false;
  }
  const bundleId = await ctx.db.transaction(async (tx) => {
    const [row] = await tx.execute<{ id: string }>(
      sql`insert into data_bundles (id, version, kind, status, published_at)
          values (${newId()}::uuid, ${version}, 'money', 'loading',
                  ${publishedAt}::timestamptz)
          on conflict (version) do nothing
          returning id`,
      'objects',
    );
    if (row !== undefined) {
      await ctx.enqueue(
        'money.load',
        { bundleId: row.id, mode: 'new' },
        { tx, singletonKey: `money:${version}` },
      );
    }
    return row?.id ?? null;
  });
  return bundleId !== null;
}

/** The age alarm: a money bundle was loaded once and none since for more than 14 days. */
async function checkStale(ctx: JobContext): Promise<void> {
  // index: data_bundles_loaded
  const [newest] = await ctx.db.execute<{ t_ms: number | null }>(
    sql`select (extract(epoch from max(loaded_at)) * 1000)::float8 as t_ms from data_bundles
        where kind = 'money' and status = 'loaded'`,
    'objects',
  );
  const loadedMs = newest?.t_ms ?? null;
  if (loadedMs === null) {
    return;
  }
  const sinceMs = ctx.now().getTime() - loadedMs;
  if (sinceMs <= MONEY_STALE_SECONDS * 1000) {
    return;
  }
  // A throttled send returns null; that is success.
  await ctx.enqueue(
    'ops.alert',
    {
      kind: 'bundle_stale',
      values: { kind: 'money', hoursSince: Math.floor(sinceMs / HOUR_MS) },
    },
    { throttle: { seconds: STALE_ALERT_WINDOW_SECONDS, key: 'stale:money' } },
  );
}

export const moneyPoll: JobDefinition<'money.poll'> = {
  name: 'money.poll',
  queue: QUEUE_OPTIONS['money.poll'].queue,
  work: QUEUE_OPTIONS['money.poll'].work,
  async handle(_payload, ctx) {
    const pointer = await readPointer(ctx);
    let outcome: 'none' | 'invalid' | 'current' | 'new' =
      pointer.kind === 'none' ? 'none' : 'invalid';
    if (pointer.kind === 'money') {
      outcome = (await startNewer(ctx, pointer)) ? 'new' : 'current';
    }
    await checkStale(ctx);
    if (outcome === 'new' && pointer.kind === 'money') {
      ctx.log.info('money.poll.done', { pointer: outcome, version: pointer.version });
    } else {
      ctx.log.info('money.poll.done', { pointer: outcome });
    }
  },
};
