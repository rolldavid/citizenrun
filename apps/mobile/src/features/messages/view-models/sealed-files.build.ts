import { shownFileName } from '@/lib/private-files';
import type { FileOpening, FileProblem, FileView } from '@/lib/private-files';

import type { ChatAttachment, LocalAttachment, MessageFile, ThreadMessage } from './thread.types';

// The pure rules of a photo, a video or a file in a private chat: what is drawn of it, and what can be
// done. No React, no clock, no wording.

export type FileBinders = {
  /** Takes a message back that has not left: the same as dropping one that failed. */
  discard: (message: string) => void;
  retry: (message: string) => void;
  /** Asks for the file once more. */
  open: (message: string) => void;
  /** Stops what is being opened. */
  stop: (message: string) => void;
};

/** A size or a length as its sender told it; null where it is none that can be drawn. */
const sizeOf = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) && value > 0 ? value : null;

/** What a message draws of its file. The names and numbers are the sender's word alone. */
export function attachmentOfFile(message: string, file: FileView): ChatAttachment {
  const name = file.name === null ? '' : shownFileName(file.name);
  const [width, height] = [sizeOf(file.width), sizeOf(file.height)];
  const hasShape = width !== null && height !== null;
  return {
    // A message has one file, so its id is the file's as well.
    id: message,
    kind: file.kind,
    state: 'ready',
    name: name === '' ? null : name,
    contentType: file.contentType,
    sizeBytes: sizeOf(file.bytes) ?? 0,
    width: hasShape ? width : null,
    height: hasShape ? height : null,
    durationMs: sizeOf(file.durationMs),
    blurhash: null,
  };
}

function standingOf({ way }: FileView, opening: FileOpening): MessageFile | null {
  switch (way?.step) {
    case 'waiting':
      return { state: 'waiting' };
    case 'sealing':
      return { state: 'preparing', share: way.share };
    case 'sending':
      return { state: 'sending', share: way.share };
    case 'failed':
      return { state: 'failed', problem: way.problem };
    case undefined:
      return opening === null
        ? null
        : opening.state === 'no_connection'
          ? { state: 'unreached' }
          : opening;
  }
}

/** The same file fails the same way again: it can only be dropped, and another one chosen. */
const ENDS: ReadonlySet<FileProblem> = new Set(['too_large', 'not_here', 'refused']);

/**
 * What a file changes about its message. One on its way can be cancelled, one that failed can go again
 * where that may help, and one that was not reached can be asked for once more.
 */
export function withFile(
  entry: ThreadMessage,
  file: FileView,
  opening: FileOpening,
  /** The copy that was chosen here, while it is held. */
  localAttachment: LocalAttachment | null,
  bind: FileBinders,
): ThreadMessage {
  const { id } = entry.message;
  const message = { ...entry.message, attachment: attachmentOfFile(id, file) };
  const standing = standingOf(file, opening);
  if (standing === null) return { ...entry, message, localAttachment };
  const drawn = { ...entry, message, localAttachment, file: standing };
  const discard = (): void => {
    bind.discard(id);
  };
  switch (standing.state) {
    case 'waiting':
    case 'preparing':
    case 'sending':
      return { ...drawn, local: 'pending', onDiscard: discard, onRetry: null };
    case 'failed':
      return {
        ...drawn,
        local: 'failed',
        onDiscard: discard,
        onRetry: ENDS.has(standing.problem)
          ? null
          : () => {
              bind.retry(id);
            },
      };
    case 'opening':
      // A photo opens by itself as it comes into view: there is nothing to stop.
      return file.kind === 'photo'
        ? drawn
        : {
            ...drawn,
            onDiscard: () => {
              bind.stop(id);
            },
          };
    case 'unreached':
      return {
        ...drawn,
        onRetry: () => {
          bind.open(id);
        },
      };
    case 'gone':
    case 'damaged':
      return drawn;
  }
}
