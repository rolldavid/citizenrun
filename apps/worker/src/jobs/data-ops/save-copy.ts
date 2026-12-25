import { getOwnerUpload, markUploadCopied, markUploadFailed } from '@citizenrun/db';
import { OwnerSaveSidecarSchema } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, headObject, putObject } from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { CopySourceMissingError, copyAcross } from './copy-across.ts';
import type { CopyResult } from './copy-across.ts';

// J-data-ops.save-copy: copies one completed owner upload from the private `media` bucket into
// the `data` bucket beside its sidecar, records the copy and deletes the media object (D-986).
// Never logs the file name or a key: the upload id and counts only.

/** The prefix of owner-saved files in the `data` bucket (PIPE-bucket-layout). */
export const OWNER_SAVES_PREFIX = 'owner-saves/';

const EXTENSION = /^[a-z0-9]{1,8}$/;

/** The lower-case extension of `fileName` when it is 1 to 8 letters and digits, else `bin`. */
export function saveExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const extension = dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
  return EXTENSION.test(extension) ? extension : 'bin';
}

/**
 * The save id of an upload, and the data keys of its copy and its sidecar (`<save id>.meta.json`,
 * so a saved `.json` file keeps its own extension; PIPE-bucket-layout).
 */
export function uploadSaveKeys(upload: { id: string; folder: string; fileName: string }): {
  saveId: string;
  file: string;
  sidecar: string;
} {
  const saveId = `u-${upload.id}`;
  const base = `${OWNER_SAVES_PREFIX}${upload.folder}/${saveId}`;
  return {
    saveId,
    file: `${base}.${saveExtension(upload.fileName)}`,
    sidecar: `${base}.meta.json`,
  };
}

async function fail(
  ctx: JobContext,
  uploadId: string,
  reason: 'missing' | 'too_large' | 'copy_failed',
): Promise<void> {
  await markUploadFailed(ctx.db, uploadId, reason);
  ctx.log.warn('data_ops.save_copy.failed', { uploadId, reason });
}

// Through the media trash, as every media delete is (OPS-media-trash).
async function deleteUpload(ctx: JobContext, mediaKey: string): Promise<void> {
  await deleteMediaObjects(ctx.storage.media, [mediaKey], 'cleanup', {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
}

async function tooLarge(ctx: JobContext, uploadId: string, mediaKey: string): Promise<void> {
  await deleteUpload(ctx, mediaKey);
  await fail(ctx, uploadId, 'too_large');
}

/**
 * J-data-ops.save-copy: does nothing unless the upload is completed and neither copied nor
 * failed. Heads the media object (`missing` when absent or empty; `too_large`, and the object
 * deleted, when larger than declared), streams it into `data` at `owner-saves/<folder>/u-<upload
 * id>.<ext>` in 64 MiB parts with its SHA-256, writes the sidecar (`via: 'upload'`), sets the copy
 * columns and deletes the media object. A failure is retried; the last attempt's failure sets
 * `copy_failed` before the job fails. A run that finds the upload copied deletes the media object an
 * earlier run could not delete.
 */
export const dataOpsSaveCopy: JobDefinition<'data-ops.save-copy'> = {
  name: 'data-ops.save-copy',
  queue: QUEUE_OPTIONS['data-ops.save-copy'].queue,
  work: QUEUE_OPTIONS['data-ops.save-copy'].work,
  async handle(payload, ctx) {
    const { uploadId } = payload;
    const upload = await getOwnerUpload(ctx.db, uploadId);
    if (upload === null) {
      ctx.log.warn('data_ops.save_copy.skipped', { uploadId, reason: 'unknown' });
      return;
    }
    if (upload.copiedAt !== null) {
      // The copy is recorded before the delete, so a delete that failed is finished here.
      const left = await headObject(ctx.storage.media, upload.mediaKey, ctx.signal);
      if (left !== null) {
        await deleteUpload(ctx, upload.mediaKey);
        ctx.log.info('data_ops.save_copy.cleaned', { uploadId });
        return;
      }
    }
    const completedAt = upload.completedAt;
    if (completedAt === null || upload.copiedAt !== null || upload.failedReason !== null) {
      ctx.log.info('data_ops.save_copy.skipped', { uploadId, reason: 'not_pending' });
      return;
    }
    let recorded = false;
    try {
      const head = await headObject(ctx.storage.media, upload.mediaKey, ctx.signal);
      if (head === null || head.size === 0) {
        await fail(ctx, uploadId, 'missing');
        return;
      }
      if (head.size > upload.declaredBytes) {
        await tooLarge(ctx, uploadId, upload.mediaKey);
        return;
      }
      const keys = uploadSaveKeys(upload);
      let copied: CopyResult;
      try {
        copied = await copyAcross({
          source: ctx.storage.media,
          sourceKey: upload.mediaKey,
          target: ctx.storage.data,
          targetKey: keys.file,
          contentType: upload.contentType,
          maxBytes: upload.declaredBytes,
          signal: ctx.signal,
          afterPart: () => ctx.touch(),
        });
      } catch (error) {
        if (error instanceof CopySourceMissingError) {
          await fail(ctx, uploadId, 'missing');
          return;
        }
        if (error instanceof ObjectTooLargeError) {
          await tooLarge(ctx, uploadId, upload.mediaKey);
          return;
        }
        throw error;
      }
      const sidecar = OwnerSaveSidecarSchema.parse({
        version: 1,
        save_id: keys.saveId,
        folder: upload.folder,
        name: upload.fileName,
        sha256: copied.sha256,
        bytes: copied.bytes,
        content_type: upload.contentType,
        saved_at: completedAt.toISOString(),
        via: 'upload',
      });
      await putObject(
        ctx.storage.data,
        keys.sidecar,
        new TextEncoder().encode(JSON.stringify(sidecar)),
        { contentType: 'application/json' },
        ctx.signal,
      );
      await markUploadCopied(ctx.db, {
        id: uploadId,
        dataKey: keys.file,
        sha256: copied.sha256,
        bytes: copied.bytes,
        now: ctx.now(),
      });
      recorded = true;
      await deleteUpload(ctx, upload.mediaKey);
      ctx.log.info('data_ops.save_copy.done', { uploadId, bytes: copied.bytes });
    } catch (error) {
      if (ctx.job.isFinalAttempt && !recorded) {
        await fail(ctx, uploadId, 'copy_failed');
      }
      throw error;
    }
  },
};
