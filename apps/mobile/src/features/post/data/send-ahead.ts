import { upload } from '@/platform/upload';
import type { PickedVideo, PreparedFile, PrepareOutcome } from '@/platform/upload';

import { requestPostTicket } from './post-requests';

// Sends the files of a post while its caption is still being written, so that "Post" has little
// left to wait for. Nothing of it is shown and nothing of it fails a post: a file that did not
// arrive this way is sent by the post's own upload. No file, URI or key is logged.

/** What can be sent ahead: a photo or slide that is ready, or a video as it was picked. */
export type AheadSource = PreparedFile | PickedVideo;

/** One file on its way before its post. */
export type Ahead = {
  prepared: Promise<PrepareOutcome>;
  sent: Promise<string | null>; // the key the bucket took; null when it has to be sent again
  fraction: () => number; // of a video's preparation
  sentBytes: () => number;
  watch: (listener: () => void) => () => void;
  stop: () => void; // the file is not wanted any more
};

/** How many files are sent at the same time. */
const AT_ONCE = 3;
/**
 * How many files may be sent for nothing while the app is open. Every file counts toward the
 * day's quota of the account, so a person who keeps changing their mind sends the rest at "Post".
 */
const TO_SPARE = { photo: 20, video: 1 } as const;

const going = new Map<AheadSource, Ahead>();
let spared = { photo: 0, video: 0 };
let free = AT_ONCE;
let waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (free > 0) {
    free -= 1;
  } else {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
  }
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next === undefined) free += 1;
    else next();
  }
}

/** Settles when the file is not wanted any more, so that it gives its turn to another at once. */
function stopped(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    signal.addEventListener(
      'abort',
      () => {
        resolve(null);
      },
      { once: true },
    );
  });
}

async function send(
  file: PreparedFile,
  signal: AbortSignal,
  onSent: (bytes: number) => void,
): Promise<string | null> {
  const isStopped = (): boolean => signal.aborted;
  if (isStopped()) return null;
  const ticket = await requestPostTicket(file);
  if (!ticket.ok || isStopped()) return null;
  const outcome = await upload.send(file, ticket.value, {
    onProgress: (progress) => {
      onSent(progress.sentBytes);
    },
    signal,
  });
  return outcome.kind === 'sent' ? outcome.key : null;
}

function begin(source: AheadSource): Ahead {
  const abort = new AbortController();
  const { signal } = abort;
  const listeners = new Set<() => void>();
  let fraction = 0;
  let sentBytes = 0;
  const tell = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const isPicked = !('contentType' in source);
  const prepared: Promise<PrepareOutcome> = isPicked
    ? upload.prepareVideo(source, {
        onProgress: (value) => {
          fraction = value;
          tell();
        },
        signal,
      })
    : Promise.resolve({ kind: 'ready', file: source });
  const sent = prepared
    .then((outcome) =>
      outcome.kind === 'ready'
        ? inTurn(() =>
            Promise.race([
              send(outcome.file, signal, (bytes) => {
                sentBytes = bytes;
                tell();
              }),
              stopped(signal),
            ]),
          )
        : null,
    )
    .catch(() => null);
  return {
    prepared,
    sent,
    fraction: () => fraction,
    sentBytes: () => sentBytes,
    watch: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop: () => {
      if (signal.aborted) return;
      abort.abort();
      if (!isPicked) return;
      // The file made of a video is nobody's now; the web sends the picked one itself.
      void prepared.then(
        (outcome) => {
          if (outcome.kind === 'ready' && outcome.file.previewUri !== source.previewUri) {
            upload.release([outcome.file]);
          }
        },
        () => undefined,
      );
    },
  };
}

export const sendAhead = {
  /** Starts sending each file that is not on its way yet. */
  start: (sources: readonly AheadSource[]): void => {
    for (const source of sources) {
      if (going.has(source) || spared[source.kind] >= TO_SPARE[source.kind]) continue;
      going.set(source, begin(source));
    }
  },
  /** Hands a file on its way to the post that needs it; null when it was not sent ahead. */
  take: (source: AheadSource): Ahead | null => {
    const ahead = going.get(source) ?? null;
    going.delete(source);
    return ahead;
  },
  /** These files belong to no post any more. What the bucket took is swept there. */
  stop: (sources: readonly AheadSource[]): void => {
    for (const source of sources) {
      const ahead = going.get(source);
      if (ahead === undefined) continue;
      going.delete(source);
      spared = { ...spared, [source.kind]: spared[source.kind] + 1 };
      ahead.stop();
    }
  },
  stopAll: (): void => {
    for (const ahead of going.values()) ahead.stop();
    going.clear();
  },
  resetForTests: (): void => {
    sendAhead.stopAll();
    spared = { photo: 0, video: 0 };
    free = AT_ONCE;
    waiting = [];
  },
};
