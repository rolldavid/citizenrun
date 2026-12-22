import type { CreateUploadBody, PersonDetail, UploadTicket } from '@citizenrun/shared';

import { readApiFailure } from '@/lib/view-models/query';
import type { PickedMedia, PreparedFile, UploadModule } from '@/platform/upload/types';

import type { PersonPhotoFailure } from '../view-models/person.types';

export type PersonPhotoFlowDeps = {
  upload: UploadModule;
  createUpload: (body: CreateUploadBody) => Promise<UploadTicket>; // E-UPL-01
  setPersonPhoto: (personId: string, uploadKey: string) => Promise<PersonDetail>; // E-PPL-07
};

export type PersonPhotoFlowResult =
  | { kind: 'done'; person: PersonDetail }
  | { kind: 'cancelled' }
  | { kind: 'failed'; failure: PersonPhotoFailure };

// One expired ticket is replaced once; a second expiry fails (PM-upload).
const SEND_ATTEMPTS = 2;

const CANCELLED: PersonPhotoFlowResult = { kind: 'cancelled' };

function failed(failure: PersonPhotoFailure): PersonPhotoFlowResult {
  return { kind: 'failed', failure };
}

/** A refused ticket: the daily or hourly limit, or any other refusal. */
function ticketFailure(error: unknown): PersonPhotoFailure {
  const failure = readApiFailure(error);
  return failure.kind === 'api' &&
    (failure.code === 'rate_limited' || failure.code === 'daily_limit_reached')
    ? 'rate_limited'
    : 'generic';
}

type Sent = { kind: 'sent'; key: string } | { kind: 'result'; result: PersonPhotoFlowResult };

async function sendWithTickets(
  deps: PersonPhotoFlowDeps,
  file: PreparedFile,
  opts: { onProgress: (p: { sentBytes: number; totalBytes: number }) => void; signal: AbortSignal },
): Promise<Sent> {
  for (let attempt = 0; attempt < SEND_ATTEMPTS; attempt += 1) {
    let ticket: UploadTicket;
    try {
      // `size` is the prepared file's, never the picked file's.
      ticket = await deps.createUpload({
        kind: 'photo',
        purpose: 'person_photo',
        contentType: file.contentType,
        size: file.size,
      });
    } catch (error) {
      return { kind: 'result', result: failed(ticketFailure(error)) };
    }
    const outcome = await deps.upload.send(file, ticket, opts);
    switch (outcome.kind) {
      case 'sent':
        return { kind: 'sent', key: outcome.key };
      case 'expired':
        break;
      case 'refused':
      case 'failed':
        return { kind: 'result', result: failed('upload_failed') };
      case 'cancelled':
        return { kind: 'result', result: CANCELLED };
    }
  }
  return { kind: 'result', result: failed('upload_failed') };
}

/**
 * Pick, crop to the centred square, prepare, ticket, send, attach (PM-upload, D-547). Never
 * throws, and logs nothing: no key, URL, size or file name.
 */
export async function runPersonPhotoFlow(
  deps: PersonPhotoFlowDeps,
  personId: string,
  opts: { onProgress: (p: { sentBytes: number; totalBytes: number }) => void; signal: AbortSignal },
): Promise<PersonPhotoFlowResult> {
  const made: (PickedMedia | PreparedFile)[] = [];
  try {
    // The first awaited call: on the web the picker opens only inside the press.
    const picked = await deps.upload.pickAvatarPhoto();
    switch (picked.kind) {
      case 'picked':
        break;
      case 'cancelled':
        return CANCELLED;
      case 'denied':
        return picked.state === 'blocked' ? failed('photos_blocked') : CANCELLED;
      case 'failed':
      case 'invalid_selection':
      case 'unsupported':
        return failed('prepare_failed');
    }
    made.push(...picked.items);
    const item = picked.items[0];
    if (item === undefined) return CANCELLED;
    if (item.kind !== 'photo') return failed('prepare_failed');

    const side = Math.min(item.width, item.height);
    const prepared = await deps.upload.preparePhoto(item, {
      crop: {
        originX: Math.floor((item.width - side) / 2),
        originY: Math.floor((item.height - side) / 2),
        width: side,
        height: side,
      },
    });
    switch (prepared.kind) {
      case 'ready':
        break;
      case 'rejected':
        return failed(
          prepared.reason === 'photo_too_large' || prepared.reason === 'unsupported_format'
            ? prepared.reason
            : 'prepare_failed',
        );
      case 'cancelled':
        return CANCELLED;
      case 'failed':
        return failed('prepare_failed');
    }
    made.push(prepared.file);

    const sent = await sendWithTickets(deps, prepared.file, opts);
    if (sent.kind === 'result') return sent.result;

    try {
      // The body is { uploadKey } (D-466).
      const person = await deps.setPersonPhoto(personId, sent.key);
      return { kind: 'done', person };
    } catch {
      return failed('generic');
    }
  } catch {
    return failed('generic');
  } finally {
    if (made.length > 0) deps.upload.release(made);
  }
}
