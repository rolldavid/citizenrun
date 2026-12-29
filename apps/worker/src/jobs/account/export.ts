import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dataExports, people, readRoomsOfUser, selectExportMessages, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { personReplies, recordReports } from '@citizenrun/db/records';
import { BRAND, EXPORT_FILE_TTL_MS } from '@citizenrun/shared';
import type { ExportFile } from '@citizenrun/shared';
import { exportKey } from '@citizenrun/shared/storage';
import { and, asc, eq } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { putObject } from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { buildExportFile } from './export-file.ts';
import { roomMessagesOf } from './export-rooms.ts';

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/**
 * The record reports the user filed, oldest first; never the deciding admin or the decision note.
 * A `/support` report has no reporter and is in no user's export.
 */
export async function recordReportsFiledBy(
  db: Db,
  userId: string,
): Promise<ExportFile['recordReportsFiled']> {
  // index: record_reports_reporter
  const rows = await db
    .select({
      targetType: recordReports.targetType,
      targetKey: recordReports.targetKey,
      sourceUrl: recordReports.sourceUrl,
      reason: recordReports.reason,
      note: recordReports.note,
      status: recordReports.status,
      resolution: recordReports.resolution,
      createdAt: recordReports.createdAt,
      decidedAt: recordReports.decidedAt,
    })
    .from(recordReports)
    .where(eq(recordReports.reporterId, userId))
    .orderBy(asc(recordReports.id));
  return rows.map((row) => ({
    targetType: row.targetType,
    targetKey: row.targetKey,
    sourceUrl: row.sourceUrl,
    reason: row.reason,
    note: row.note,
    status: row.status,
    resolution: row.resolution,
    createdAt: row.createdAt.toISOString(),
    decidedAt: isoOrNull(row.decidedAt),
  }));
}

/** The replies the user wrote, by the person's slug and the issue, oldest first. */
export async function repliesWrittenBy(
  db: Db,
  userId: string,
): Promise<ExportFile['repliesWritten']> {
  // index: person_replies_author
  const rows = await db
    .select({
      personSlug: people.slug,
      issueId: personReplies.issueId,
      body: personReplies.body,
      createdAt: personReplies.createdAt,
      updatedAt: personReplies.updatedAt,
    })
    .from(personReplies)
    .innerJoin(people, eq(people.id, personReplies.personId))
    .where(eq(personReplies.authorId, userId))
    .orderBy(asc(personReplies.id));
  return rows.map((row) => ({
    personSlug: row.personSlug,
    issueId: row.issueId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** The rooms the user is or was in, as the export names them. */
export async function roomsOf(db: Db, userId: string, now: Date): Promise<ExportFile['rooms']> {
  const rooms = await readRoomsOfUser(db, userId, now);
  return rooms.map((room) => ({
    ...room,
    joinedAt: room.joinedAt.toISOString(),
    leftAt: room.leftAt === null ? null : room.leftAt.toISOString(),
  }));
}

/**
 * Every message the user can still see, by conversation, through the message-body module and
 * nothing else (D-405): removed messages, those before the user's `cleared_at` and
 * the other member's unfinished or blocked photos are already left out. A photo is `hasPhoto`; no
 * link or key enters the file (PCM-43).
 */
export async function conversationsOf(
  db: Db,
  userId: string,
): Promise<ExportFile['conversations']> {
  const groups = await selectExportMessages(db, userId);
  return groups.map((group) => ({
    id: group.conversationId,
    otherHandle: group.otherHandle,
    messages: group.messages.map((message) => ({
      id: message.id,
      fromMe: message.fromUser,
      body: message.body,
      hasPhoto: message.hasPhoto,
      attachment: message.attachment,
      sharedType: message.sharedType,
      sharedId: message.sharedId,
      createdAt: message.createdAt,
    })),
  }));
}

// Marks a queued export failed; an export that left `queued` is left as it is.
async function markFailed(ctx: JobContext, exportId: string): Promise<void> {
  await ctx.db
    .update(dataExports)
    .set({ status: 'failed' })
    .where(and(eq(dataExports.id, exportId), eq(dataExports.status, 'queued')));
}

// The export of an account being deleted, or gone: its file goes at once with no trash copy, as
// J-account.delete removes the rest of the account's objects, and the row ends `failed`. The file
// goes first, so a retry after a failed delete still finds the row queued.
async function discard(ctx: JobContext, userId: string, exportId: string): Promise<void> {
  await deleteMediaObjects(ctx.storage.media, [exportKey(userId, exportId)], 'account_deletion', {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await markFailed(ctx, exportId);
}

// Writes the file through a temporary folder and uploads it; returns its size in bytes.
async function uploadExport(
  ctx: JobContext,
  key: string,
  json: string,
  now: Date,
): Promise<number> {
  const dir = await mkdtemp(join(tmpdir(), 'export-'));
  try {
    const path = join(dir, 'export.json');
    await writeFile(path, json, 'utf8');
    const { size } = await stat(path);
    const date = now.toISOString().slice(0, 10);
    await putObject(
      ctx.storage.media,
      key,
      createReadStream(path),
      {
        contentType: 'application/json',
        contentDisposition: `attachment; filename="${BRAND.slug}-export-${date}.json"`,
        cacheControl: 'private, no-store',
        contentLength: size,
      },
      ctx.signal,
    );
    return size;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * J-account.export: writes one queued export as an ExportFile to `exports/<user id>/<export id>.json`
 * in `media` and marks it ready for EXPORT_FILE_TTL_MS. An export of an account being deleted ends
 * `failed`; on the last attempt a retryable error marks it `failed` before it is rethrown. The
 * transaction that makes it ready raises the `export_ready` notice. No link to the file is ever
 * emailed or logged; the one log line holds the size.
 */
export const accountExport: JobDefinition<'account.export'> = {
  name: 'account.export',
  queue: QUEUE_OPTIONS['account.export'].queue,
  work: QUEUE_OPTIONS['account.export'].work,
  async handle(payload, ctx) {
    const { exportId } = payload;
    const [row] = await ctx.db
      .select({ id: dataExports.id, userId: dataExports.userId, status: dataExports.status })
      .from(dataExports)
      .where(eq(dataExports.id, exportId));
    if (row === undefined || row.status !== 'queued') {
      return;
    }
    const [user] = await ctx.db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, row.userId));
    if (user === undefined || user.status === 'deleting') {
      await discard(ctx, row.userId, exportId);
      return;
    }

    try {
      const now = ctx.now();
      const filed = await recordReportsFiledBy(ctx.db, row.userId);
      const replies = await repliesWrittenBy(ctx.db, row.userId);
      const conversations = await conversationsOf(ctx.db, row.userId);
      const file = await buildExportFile(ctx.db, ctx.storage.media, row.userId, now, {
        recordReportsFiled: filed,
        repliesWritten: replies,
        conversations,
        rooms: await roomsOf(ctx.db, row.userId, now),
        roomMessages: await roomMessagesOf(ctx.db, row.userId, now),
      });
      await ctx.touch();
      const key = exportKey(row.userId, exportId);
      const bytes = await uploadExport(ctx, key, JSON.stringify(file), now);
      // The account is read again with its row held, so a deletion asked for during the upload
      // either comes first and the file goes, or waits until the export is ready and J-account.delete
      // then removes the file with the rest.
      const ready = await ctx.db.transaction(async (tx) => {
        const [owner] = await tx
          .select({ status: users.status })
          .from(users)
          .where(eq(users.id, row.userId))
          .for('share');
        if (owner === undefined || owner.status === 'deleting') {
          return false;
        }
        const marked = await tx
          .update(dataExports)
          .set({
            status: 'ready',
            objectKey: key,
            readyAt: now,
            expiresAt: new Date(now.getTime() + EXPORT_FILE_TTL_MS),
          })
          .where(and(eq(dataExports.id, exportId), eq(dataExports.status, 'queued')))
          .returning({ id: dataExports.id });
        // The notice joins the transaction that made the export ready, so it is raised once.
        if (marked.length > 0) {
          await ctx.enqueue(
            'notify.event',
            {
              event: 'account_notice',
              userId: row.userId,
              kind: 'export_ready',
              subjectType: 'export',
              subjectId: exportId,
            },
            { tx },
          );
        }
        return true;
      });
      if (!ready) {
        await discard(ctx, row.userId, exportId);
        return;
      }
      ctx.log.info('account.exported', { bytes });
    } catch (error) {
      if (ctx.job.isFinalAttempt && !(error instanceof PermanentJobError)) {
        await markFailed(ctx, exportId);
      }
      throw error;
    }
  },
};
