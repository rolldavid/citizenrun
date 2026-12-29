import { dataExportAttempts, dataExports } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { exportAttemptKey } from '@citizenrun/shared/storage';
import { and, asc, eq, gt, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import type { MediaDeleteReason } from '../../lib/media-delete.ts';
import { RetryableJobError, errorClassOf } from '../types.ts';

// T-data_export_attempts: the export files no ready export owns yet. The row is written before the
// upload and goes in one of two ways: with the transaction that makes the export ready with this
// file (claimAttempt), or once the store has confirmed that the file is gone (releaseAttempt and the
// hourly rule). The two exclude each other: a file may be deleted only after its row is marked
// abandoned, and a marked row can no longer be claimed. The lease says until when the file may still
// arrive: a file deleted before that is deleted once more after it, and only then the row goes.
// Nothing here logs an id or a key.

/** No upload is still running this long after its attempt was opened: twice the job's time limit. */
export const EXPORT_ATTEMPT_LEASE_MS = 60 * 60 * 1000; // J-account.export

/** How many lost attempts one page of the hourly rule reads. */
const CLEAN_PAGE = 100;

export type ExportAttempt = { id: string; exportId: string; key: string };

/** Writes down a new attempt, with an object key no other attempt has, before its file exists. */
export async function openAttempt(
  ctx: JobContext,
  input: { exportId: string; userId: string },
): Promise<ExportAttempt> {
  const id = newId();
  const key = exportAttemptKey(input.userId, input.exportId, id);
  await ctx.db.insert(dataExportAttempts).values({
    id,
    exportId: input.exportId,
    objectKey: key,
    leaseEndsAt: new Date(ctx.now().getTime() + EXPORT_ATTEMPT_LEASE_MS),
  });
  return { id, exportId: input.exportId, key };
}

/**
 * Takes the attempt's file for the export, in the transaction that makes the export ready: the row
 * goes, and with it the only way the file could be deleted as a lost one. False when the attempt
 * was given up before; the caller then changes nothing.
 */
export async function claimAttempt(tx: Tx, attempt: ExportAttempt): Promise<boolean> {
  // index: data_export_attempts_pkey
  const claimed = await tx
    .delete(dataExportAttempts)
    .where(and(eq(dataExportAttempts.id, attempt.id), isNull(dataExportAttempts.abandonedAt)))
    .returning({ id: dataExportAttempts.id });
  return claimed.length > 0;
}

/**
 * Gives the attempt up and deletes its file, unless its export is ready with that file ('won').
 * `uploadEnded` says that nothing can write the file any more, so its row may go with it. Waits for a transaction that is claiming the attempt, so the outcome is known even when the answer
 * to a commit was lost. Throws when the store or the database does not answer; the row then stays,
 * and the hourly rule tries again until the file is confirmed gone.
 */
export async function releaseAttempt(
  ctx: JobContext,
  attempt: ExportAttempt,
  options: { reason: MediaDeleteReason; uploadEnded: boolean },
): Promise<'won' | 'released'> {
  const now = sql`${ctx.now().toISOString()}::timestamptz`;
  // index: data_export_attempts_pkey
  const abandoned = await ctx.db
    .update(dataExportAttempts)
    .set({
      abandonedAt: sql`coalesce(${dataExportAttempts.abandonedAt}, ${now})`,
      ...(options.uploadEnded
        ? { leaseEndsAt: sql`least(${dataExportAttempts.leaseEndsAt}, ${now})` }
        : {}),
    })
    .where(eq(dataExportAttempts.id, attempt.id))
    .returning({ id: dataExportAttempts.id });
  if (abandoned.length === 0) {
    // index: data_exports_pkey
    const [owner] = await ctx.db
      .select({ objectKey: dataExports.objectKey })
      .from(dataExports)
      .where(eq(dataExports.id, attempt.exportId));
    if (owner?.objectKey === attempt.key) {
      return 'won';
    }
    // The hourly rule took the row while the file was on its way.
  }
  await deleteMediaObjects(ctx.storage.media, [attempt.key], options.reason, {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await ctx.db
    .delete(dataExportAttempts)
    .where(and(eq(dataExportAttempts.id, attempt.id), lte(dataExportAttempts.leaseEndsAt, now)));
  return 'released';
}

/** Releases every attempt of one export: the export of an account that is being deleted. */
export async function releaseAttemptsOf(ctx: JobContext, exportId: string): Promise<void> {
  // The table holds the attempts in flight and the lost ones alone, so it is read whole.
  const rows = await ctx.db
    .select({ id: dataExportAttempts.id, key: dataExportAttempts.objectKey })
    .from(dataExportAttempts)
    .where(eq(dataExportAttempts.exportId, exportId));
  for (const row of rows) {
    await releaseAttempt(
      ctx,
      { ...row, exportId },
      { reason: 'account_deletion', uploadEnded: false },
    );
  }
}

/**
 * J-cleanup.retention H11: deletes the file of every attempt that was given up, or whose lease is
 * over, and its row once the lease is over. Each on its own, so one the store refuses holds up no
 * other; when any was refused the rule throws at the end, and the next run tries those again.
 * Returns the number of files dealt with.
 */
export async function cleanLostAttempts(ctx: JobContext, now: Date): Promise<number> {
  let cleaned = 0;
  let refused = 0;
  let after: string | null = null;
  for (;;) {
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    // index: data_export_attempts_pkey
    const rows: { id: string; exportId: string; key: string }[] = await ctx.db
      .select({
        id: dataExportAttempts.id,
        exportId: dataExportAttempts.exportId,
        key: dataExportAttempts.objectKey,
      })
      .from(dataExportAttempts)
      .where(
        and(
          or(isNotNull(dataExportAttempts.abandonedAt), lte(dataExportAttempts.leaseEndsAt, now)),
          after === null ? undefined : gt(dataExportAttempts.id, after),
        ),
      )
      .orderBy(asc(dataExportAttempts.id))
      .limit(CLEAN_PAGE);
    for (const row of rows) {
      after = row.id;
      try {
        const outcome = await releaseAttempt(ctx, row, {
          reason: 'restricted',
          uploadEnded: false,
        });
        if (outcome === 'released') {
          cleaned += 1;
        }
      } catch (error) {
        refused += 1;
        ctx.log.warn('account.export_file_left', { errorClass: errorClassOf(error) });
      }
    }
    await ctx.touch();
    if (rows.length < CLEAN_PAGE) {
      break;
    }
  }
  if (refused > 0) {
    throw new RetryableJobError('export_files_left');
  }
  return cleaned;
}
