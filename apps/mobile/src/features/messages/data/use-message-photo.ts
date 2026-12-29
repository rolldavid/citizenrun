import type { ErrorCode, UploadTicket } from '@citizenrun/shared';
import { createUpload } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';
import { upload } from '@/platform/upload';
import type { PickOutcome, PickedMedia, PickedPhoto, PreparedFile } from '@/platform/upload';

// The one photo of a message (PM-upload, E-UPL-01 with purpose 'message'). A picked photo is prepared
// and uploaded at once, while it sits in the composer, so a send carries only its upload key. Nothing
// about the photo (its URI, key or size) reaches a log or an error report.

export type MessageAttachment = {
  previewUri: string;
  status: 'ready' | 'uploading' | 'failed';
  /** Bytes of what is sent; null until the photo is made ready. */
  size: number | null;
  /** 0 to 1 while it goes up; null before the first byte has. */
  progress: number | null;
} | null;

export type PhotoToast =
  | { kind: 'photoOnly' }
  | {
      kind: 'upload';
      copy: 'failed' | 'prepareFailed' | 'photoTooLarge' | 'unsupportedFormat' | 'photosBlocked';
    }
  | { kind: 'error'; code: ErrorCode };

type Held = {
  status: 'uploading' | 'ready' | 'failed';
  picked: PickedPhoto;
  prepared: PreparedFile | null;
  uploadKey: string | null;
  progress: number | null;
  controller: AbortController;
};

type PhotoState = { status: 'none' } | Held;

const NONE: PhotoState = { status: 'none' };

// The files of each photo handed to a send, by message id, until the send ends (sent or discarded).
const handedOff = new Map<string, (PickedMedia | PreparedFile)[]>();

/** Frees the files kept for a sent or discarded message (upload.release). Safe to call twice. */
export function releaseLocalPhoto(messageId: string): void {
  const files = handedOff.get(messageId);
  if (files === undefined) return;
  handedOff.delete(messageId);
  upload.release(files);
}

function filesOf(held: Held): (PickedMedia | PreparedFile)[] {
  return held.prepared === null ? [held.picked] : [held.picked, held.prepared];
}

/** A message photo's ticket (E-UPL-01); the size is the prepared file's. */
function requestMessageTicket(
  file: PreparedFile,
  signal: AbortSignal,
): Promise<Outcome<UploadTicket>> {
  return attempt(() =>
    createUpload(
      { kind: 'photo', purpose: 'message', contentType: file.contentType, size: file.size },
      { signal },
    ),
  );
}

export function useMessagePhoto(onToast: (t: PhotoToast) => void): {
  attachment: MessageAttachment;
  /** Must be called inside the press handler, before any await: the web picker needs the user's gesture. */
  pick: () => void;
  /** Takes what was dropped on the page or pasted into it, by the same rules. */
  take: (outcome: PickOutcome) => void;
  /** Sends a photo that failed once more: prepared as it is, under a new ticket. */
  retry: () => void;
  remove: () => void;
  /** Hands the ready photo to a send: keeps its files for that message id and empties the attachment. Null unless ready. */
  handOff: (
    messageId: string,
  ) => { uploadKey: string; uri: string; width: number; height: number } | null;
} {
  const [state, setState] = useState<PhotoState>(NONE);
  // The state as last set, for the callbacks and the steps of an upload.
  const live = useRef<PhotoState>(NONE);
  const toast = useRef(onToast);

  useEffect(() => {
    toast.current = onToast;
  });

  const update = useCallback((next: PhotoState) => {
    live.current = next;
    setState(next);
  }, []);

  /** True while `held` is still the attachment: a removed or replaced one gets no further step. */
  const isCurrent = useCallback(
    (held: Held) => live.current === held && !held.controller.signal.aborted,
    [],
  );

  const remove = useCallback(() => {
    const current = live.current;
    if (current.status === 'none') return;
    current.controller.abort();
    upload.release(filesOf(current));
    update(NONE);
  }, [update]);

  /** Marks the attachment failed, keeping it until the person removes it, and shows the toast. */
  const fail = useCallback(
    (held: Held, shown: PhotoToast) => {
      if (!isCurrent(held)) return;
      update({ ...held, status: 'failed', progress: null });
      toast.current(shown);
    },
    [isCurrent, update],
  );

  const sendPrepared = useCallback(
    async (first: Held, prepared: PreparedFile): Promise<void> => {
      let held = first;
      for (let round = 0; round < 2; round += 1) {
        const ticket = await requestMessageTicket(prepared, held.controller.signal);
        if (!isCurrent(held)) return;
        if (!ticket.ok) {
          const { failure } = ticket;
          if (failure.kind === 'aborted') return;
          fail(
            held,
            failure.kind === 'api'
              ? { kind: 'error', code: failure.code }
              : { kind: 'upload', copy: 'failed' },
          );
          return;
        }
        const sent = await upload.send(prepared, ticket.value, {
          onProgress: ({ sentBytes, totalBytes }) => {
            if (!isCurrent(held) || totalBytes <= 0) return;
            // Whole hundredths: the browser says more often than anyone can see.
            const progress = Math.floor(Math.min(sentBytes / totalBytes, 1) * 100) / 100;
            if (progress === held.progress) return;
            held = { ...held, progress };
            update(held);
          },
          signal: held.controller.signal,
        });
        if (!isCurrent(held)) return;
        switch (sent.kind) {
          case 'sent':
            update({ ...held, status: 'ready', uploadKey: sent.key, progress: null });
            return;
          case 'cancelled':
            return;
          case 'refused':
          case 'failed':
            fail(held, { kind: 'upload', copy: 'failed' });
            return;
          case 'expired':
            // The ticket's time ran out before the upload started: one more ticket.
            break;
        }
      }
      fail(held, { kind: 'upload', copy: 'failed' });
    },
    [fail, isCurrent, update],
  );

  const prepareAndSend = useCallback(
    async (held: Held): Promise<void> => {
      const outcome = await upload.preparePhoto(held.picked, { crop: null });
      if (!isCurrent(held)) {
        if (outcome.kind === 'ready') upload.release([outcome.file]);
        return;
      }
      switch (outcome.kind) {
        case 'ready': {
          const withFile: Held = { ...held, prepared: outcome.file };
          update(withFile);
          await sendPrepared(withFile, outcome.file);
          return;
        }
        case 'rejected':
          remove();
          toast.current({
            kind: 'upload',
            copy: outcome.reason === 'photo_too_large' ? 'photoTooLarge' : 'unsupportedFormat',
          });
          return;
        case 'failed':
          remove();
          toast.current({ kind: 'upload', copy: 'prepareFailed' });
          return;
        case 'cancelled':
          remove();
          return;
      }
    },
    [isCurrent, remove, sendPrepared, update],
  );

  const picked = useCallback(
    (outcome: PickOutcome) => {
      switch (outcome.kind) {
        case 'cancelled':
          return;
        case 'denied':
          toast.current({ kind: 'upload', copy: 'photosBlocked' });
          return;
        case 'invalid_selection':
          toast.current({ kind: 'photoOnly' });
          return;
        case 'failed':
        case 'unsupported':
          toast.current({ kind: 'upload', copy: 'prepareFailed' });
          return;
        case 'picked':
          break;
      }
      const [first, ...others] = outcome.items;
      if (first === undefined) return;
      if (first.kind !== 'photo') {
        upload.release(outcome.items);
        toast.current({ kind: 'photoOnly' });
        return;
      }
      // The first photo of the pick is kept.
      if (others.length > 0) upload.release(others);
      remove();
      const held: Held = {
        status: 'uploading',
        picked: first,
        prepared: null,
        uploadKey: null,
        progress: null,
        controller: new AbortController(),
      };
      update(held);
      void prepareAndSend(held);
    },
    [prepareAndSend, remove, update],
  );

  const retry = useCallback(() => {
    const current = live.current;
    if (current.status !== 'failed' || current.prepared === null) return;
    const again: Held = { ...current, status: 'uploading', progress: null };
    update(again);
    void sendPrepared(again, current.prepared);
  }, [sendPrepared, update]);

  const pick = useCallback(() => {
    // Called first, with no await before it: the web picker opens only inside the press. It offers
    // photos alone and takes one, which is what a message holds.
    const choosing = upload.pickAvatarPhoto();
    void choosing.then(picked, () => {
      toast.current({ kind: 'upload', copy: 'prepareFailed' });
    });
  }, [picked]);

  const handOff = useCallback(
    (messageId: string) => {
      const current = live.current;
      if (current.status !== 'ready' || current.prepared === null || current.uploadKey === null) {
        return null;
      }
      handedOff.set(messageId, filesOf(current));
      update(NONE);
      return {
        uploadKey: current.uploadKey,
        uri: current.prepared.previewUri,
        width: current.prepared.width,
        height: current.prepared.height,
      };
    },
    [update],
  );

  // A photo still in the composer when the thread goes is aborted and its files freed.
  useEffect(
    () => () => {
      const current = live.current;
      if (current.status === 'none') return;
      current.controller.abort();
      upload.release(filesOf(current));
      live.current = NONE;
    },
    [],
  );

  const attachment: MessageAttachment =
    state.status === 'none'
      ? null
      : {
          previewUri: state.picked.previewUri,
          status: state.status,
          size: state.prepared?.size ?? null,
          progress: state.progress,
        };

  return { attachment, pick, take: picked, retry, remove, handOff };
}
