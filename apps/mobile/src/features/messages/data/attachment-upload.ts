import { ApiError } from '@citizenrun/shared';
import type { CreateUploadBody, ErrorCode, UploadTicket } from '@citizenrun/shared';
import { createUpload } from '@citizenrun/shared/api';
import { FILE_CONTENT_TYPES, FILE_EXTENSIONS, FILE_MAX_BYTES } from '@citizenrun/shared/rooms';
import type { FileContentType } from '@citizenrun/shared/rooms';

import { isAppOnline, subscribeAppReturn } from '@/lib/app-activity';
import { holdSession, onSessionEnd } from '@/lib/session-generation';
import { upload } from '@/platform/upload';
import type {
  PickFileOutcome,
  PickOutcome,
  PickedFile,
  PickedMedia,
  PrepareOutcome,
  PreparedFile,
  SendableFile,
} from '@/platform/upload';

import type { ChatAttachmentKind, LocalAttachment } from './chat-types';
import type { LocalFile } from './local-files';
import { keepLocalFile, localFileOf, releaseLocalFile, takeBackLocalFile } from './local-files';

// The one photo, video or file of a message, from the moment it is chosen until the message takes it. It
// goes up at once, while it stands in the bar. A lost connection stops nothing: it waits and goes on.
// One of a private chat is only made ready here: nothing of it leaves the device before it is encrypted.
// Nothing about it (its name, its address on the device, its size) reaches a log or an error report.

/** Why something cannot be sent, or did not go up: a rule of the app, or the server's answer. */
export type AttachmentProblem =
  ErrorCode | 'tooLarge' | 'tooLong' | 'fileType' | 'unreadable' | 'notPlain';

export type ChosenAttachment = {
  kind: ChatAttachmentKind;
  /** Of a photo, and of a video that can be drawn; a file is only named. */
  previewUri: string | null;
  name: string | null;
  /** Of a file, by which it is named; null where it is none that can be sent. */
  contentType: string | null;
  /** Bytes of what is sent; null until it is made ready. */
  size: number | null;
  durationMs: number | null;
  /** `waiting`: for the connection. `failed` can be tried again, `refused` cannot be sent at all. */
  status: 'preparing' | 'uploading' | 'waiting' | 'stopped' | 'failed' | 'refused' | 'ready';
  /** 0 to 1 of the step that runs; null where nothing says it. */
  progress: number | null;
  problem: AttachmentProblem | null;
};

/** What is said beside the bar, because nothing stands in it. */
export type AttachmentNotice = 'onlyOne' | 'unreadable' | 'photosBlocked' | 'notHere';

/** What a send takes over: a new upload for each message, never twice. */
export type TakenAttachment = LocalAttachment & { uploadId: string; uploadKey: string };

/**
 * Where it goes. A photo of an ordinary message between two people has an upload kind of its own;
 * everything else of a chat has one together. What is private is not sent from here.
 */
export type AttachmentWay = 'direct' | 'room' | 'private';

export type AttachmentUpload = {
  get: () => ChosenAttachment | null;
  subscribe: (listener: () => void) => () => void;
  /** Opens the picker, before anything is waited for: a browser needs the press. */
  pick: (kind: ChatAttachmentKind) => void;
  /** Takes what was dropped on the page or pasted into it. */
  take: (outcome: PickOutcome | PickFileOutcome) => void;
  /** Ends what is on its way, which stays in the bar to go on or to go; takes off anything else. */
  takeOff: () => void;
  retry: () => void;
  /** Gives what is ready to a message and empties the bar; null while it is not ready. */
  handOff: (messageKey: string) => TakenAttachment | null;
  /** The same for a private message, whose file has not gone anywhere yet. */
  handOver: (messageKey: string) => LocalAttachment | null;
  /** That message was not stored: what it took stands in the bar again, unless something else does. */
  giveBack: (messageKey: string) => void;
  /** Who hears what is said beside the bar. */
  tell: (listener: (notice: AttachmentNotice) => void) => void;
  /** The bar is there. The answer ends the work with it and frees its files. */
  begin: () => () => void;
};

/** The pauses before a try after a lost connection or a busy server. */
const PAUSES_MS = [1_000, 3_000, 8_000] as const;
/** A server that asks for more than this is told, not waited for. */
const LONGEST_WAIT_MS = 10_000;
const PER_CENT = 100;
/** The refusals another try does not change. */
const FINAL: readonly ErrorCode[] = [
  'invalid_request',
  'upload_too_large',
  'attachment_not_allowed',
  'account_suspended',
];

type Source = PickedMedia | PickedFile;
/** What is sent. Of a private one the server never hears the type, so it may be any. */
type ReadyFile = Omit<SendableFile, 'contentType'> & { contentType: string };
type Held = ChosenAttachment & {
  source: Source;
  /** Null until it is made ready. */
  file: ReadyFile | null;
  /** The same, as it goes up from here; null for a private one. */
  goesUp: SendableFile | null;
  prepared: PreparedFile | null;
  /** Of a private video, whose still no server makes. */
  still: PreparedFile | null;
  ticket: { uploadId: string; key: string } | null;
};
type Run = { controller: AbortController; isSameSession: () => boolean };
type Step = 'sent' | 'over' | 'lost' | 'expired' | { problem: ErrorCode } | { waitMs: number };

/** The type a document counts as: by the ending of its name, else by what the device says. */
export function fileTypeOf({
  name,
  mimeType,
}: Pick<PickedFile, 'name' | 'mimeType'>): FileContentType | null {
  const ending = name.toLowerCase().split('.').at(-1);
  return (
    FILE_CONTENT_TYPES.find((type) => FILE_EXTENSIONS[type] === ending) ??
    FILE_CONTENT_TYPES.find((type) => type === mimeType) ??
    null
  );
}

const ANY_TYPE = 'application/octet-stream';
const ANY_FILE = ['*/*'];
/** A private file may be of any type, also of one that the device cannot name. */
const typeIn = (way: AttachmentWay, source: PickedFile): string | null =>
  way === 'private' ? (fileTypeOf(source) ?? source.mimeType ?? ANY_TYPE) : fileTypeOf(source);

function chosen(way: AttachmentWay, source: Source): Held {
  return {
    kind: source.kind,
    previewUri: source.kind === 'file' ? null : source.previewUri,
    name: source.kind === 'file' ? source.name : null,
    contentType: source.kind === 'file' ? typeIn(way, source) : null,
    size: source.kind === 'file' ? source.fileSize : null,
    durationMs: source.kind === 'video' ? source.durationMs : null,
    status: 'preparing',
    progress: null,
    problem: null,
    source,
    file: null,
    goesUp: null,
    prepared: null,
    still: null,
    ticket: null,
  };
}

/** Waits, at most `ms`; null waits for the connection. The app or the network coming back ends it. */
function rest(ms: number | null, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = (): void => {
      if (timer !== null) clearTimeout(timer);
      stopHearing();
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = ms === null ? null : setTimeout(end, ms);
    const stopHearing = subscribeAppReturn(end);
    signal.addEventListener('abort', end);
  });
}

function problemOf(outcome: Extract<PrepareOutcome, { kind: 'rejected' }>): AttachmentProblem {
  switch (outcome.reason) {
    case 'video_too_long':
      return 'tooLong';
    case 'video_too_large':
    case 'photo_too_large':
      return 'tooLarge';
    case 'unsupported_format':
      return 'unreadable';
    case 'not_plain':
      return 'notPlain';
  }
}

/** A file as it is, or why it cannot be sent. */
function checked(way: AttachmentWay, source: PickedFile): ReadyFile | AttachmentProblem {
  const contentType = typeIn(way, source);
  if (contentType === null) return 'fileType';
  const { fileSize: size, previewUri } = source;
  if (size === null || size === 0) return 'unreadable';
  return size > FILE_MAX_BYTES ? 'tooLarge' : { previewUri, size, contentType };
}

function stepOf(error: unknown): Step {
  if (!(error instanceof ApiError)) return 'lost';
  const { code, retryAfterSeconds } = error;
  if (code === 'rate_limited' || code === 'unavailable' || code === 'internal') {
    const waitMs = (retryAfterSeconds ?? 0) * 1_000;
    if (waitMs <= LONGEST_WAIT_MS) return waitMs === 0 ? 'lost' : { waitMs };
  }
  return { problem: code };
}

/** One bar's attachment. */
export function createAttachmentUpload(way: AttachmentWay): AttachmentUpload {
  let held: Held | null = null;
  let run: Run | null = null;
  /** What a message took last, as it stood here. */
  let handed: { messageKey: string; held: Held } | null = null;
  let isOpen = false;
  let onNotice: (notice: AttachmentNotice) => void = () => undefined;
  const listeners = new Set<() => void>();

  const show = (next: Held | null): void => {
    held = next;
    for (const listener of [...listeners]) listener();
  };
  const change = (next: Partial<Held>): void => {
    if (held !== null) show({ ...held, ...next });
  };
  /** On a phone the picker's copy of something private goes as well. */
  const sourceOf = ({ previewUri }: Source): LocalFile => ({
    previewUri,
    withPicked: way === 'private',
  });
  const filesOf = ({ source, prepared, still }: Held): LocalFile[] => [
    sourceOf(source),
    ...[prepared, still].flatMap((one) => (one === null ? [] : [{ previewUri: one.previewUri }])),
  ];
  const isCurrent = (own: Run): boolean =>
    run === own && !own.controller.signal.aborted && own.isSameSession();

  const halt = (): void => {
    run?.controller.abort();
    run = null;
  };
  const remove = (): void => {
    halt();
    if (held === null) return;
    upload.release(filesOf(held));
    show(null);
  };
  const end = (status: 'failed' | 'refused', problem: AttachmentProblem | null): void => {
    run = null;
    change({ status, problem, progress: null });
  };
  /** Whole hundredths: a browser says more often than anyone can see. */
  const said = (own: Run, share: number): void => {
    const progress = Math.floor(Math.min(Math.max(share, 0), 1) * PER_CENT) / PER_CENT;
    if (isCurrent(own) && held?.progress !== progress) change({ progress });
  };

  /** Null where it did not get ready, or is over. */
  const makeReady = async (own: Run, source: Source): Promise<Held | null> => {
    if (source.kind === 'file') {
      const file = checked(way, source);
      if (typeof file === 'string') {
        end('refused', file);
        return null;
      }
      const contentType = fileTypeOf(source);
      const isSentHere = way !== 'private' && contentType !== null;
      change({ file, size: file.size, goesUp: isSentHere ? { ...file, contentType } : null });
      return held;
    }
    const { signal } = own.controller;
    const outcome =
      source.kind === 'photo'
        ? await upload.preparePhoto(source, { crop: null, signal })
        : await upload.prepareVideo(source, {
            onProgress: (share) => {
              said(own, share);
            },
            signal,
            plain: way === 'private',
          });
    if (!isCurrent(own)) {
      if (outcome.kind === 'ready') upload.release([outcome.file]);
      return null;
    }
    switch (outcome.kind) {
      case 'ready': {
        const { file } = outcome;
        const goesUp = way === 'private' ? null : file;
        const still =
          way === 'private' && file.kind === 'video' ? await upload.stillOf(file) : null;
        if (!isCurrent(own)) {
          upload.release([file, ...(still === null ? [] : [still])]);
          return null;
        }
        change({
          file,
          goesUp,
          still,
          prepared: file,
          size: file.size,
          durationMs: file.durationMs,
        });
        return held;
      }
      case 'rejected':
        end('refused', problemOf(outcome));
        return null;
      case 'failed':
        end('refused', 'unreadable');
        return null;
      case 'cancelled':
        end('failed', null);
        return null;
    }
  };

  const goUp = async (own: Run, kind: ChatAttachmentKind, file: SendableFile): Promise<Step> => {
    const { signal } = own.controller;
    let ticket: UploadTicket;
    try {
      const purpose: CreateUploadBody['purpose'] =
        kind === 'photo' && way === 'direct' ? 'message' : 'chat';
      const { contentType, size } = file;
      ticket = await createUpload({ kind, purpose, contentType, size }, { signal });
    } catch (error) {
      return isCurrent(own) ? stepOf(error) : 'over';
    }
    if (!isCurrent(own)) return 'over';
    const sent = await upload.send(file, ticket, {
      onProgress: ({ sentBytes, totalBytes }) => {
        if (totalBytes > 0) said(own, sentBytes / totalBytes);
      },
      signal,
    });
    if (!isCurrent(own)) return 'over';
    switch (sent.kind) {
      case 'sent':
        change({ ticket: { uploadId: ticket.uploadId, key: sent.key } });
        return 'sent';
      case 'expired':
        return 'expired';
      case 'cancelled':
        return 'over';
      case 'refused':
        return { problem: 'upload_invalid' };
      case 'failed':
        return 'lost';
    }
  };

  const work = async (own: Run, first: Held): Promise<void> => {
    const { signal } = own.controller;
    const made = first.file === null ? await makeReady(own, first.source) : first;
    if (made === null || !isCurrent(own)) return;
    const { goesUp: file } = made;
    if (file === null) {
      run = null;
      change({ status: 'ready', progress: null });
      return;
    }
    let failures = 0;
    for (;;) {
      if (!isAppOnline()) {
        change({ status: 'waiting', progress: null });
        await rest(null, signal);
        if (!isCurrent(own)) return;
        continue;
      }
      change({ status: 'uploading', progress: null });
      const step = await goUp(own, first.kind, file);
      if (step === 'over') return;
      if (step === 'sent') {
        run = null;
        change({ status: 'ready', progress: null });
        return;
      }
      if (typeof step === 'object' && 'problem' in step) {
        end(FINAL.includes(step.problem) ? 'refused' : 'failed', step.problem);
        return;
      }
      const pause = PAUSES_MS[failures];
      failures += 1;
      // A connection that is gone starts the tries anew once it is back.
      if (!isAppOnline()) failures = 0;
      else if (pause === undefined) {
        end('failed', null);
        return;
      } else if (step !== 'expired') {
        const isBusy = typeof step === 'object';
        if (!isBusy) change({ status: 'waiting', progress: null });
        await rest(isBusy ? step.waitMs : pause, signal);
        if (!isCurrent(own)) return;
      }
    }
  };
  const start = (from: Held): void => {
    halt();
    const own: Run = { controller: new AbortController(), isSameSession: holdSession() };
    run = own;
    show({
      ...from,
      status: from.file === null ? 'preparing' : 'uploading',
      progress: null,
      problem: null,
    });
    void work(own, from).catch(() => {
      if (isCurrent(own)) end('failed', null);
    });
  };

  const take = (outcome: PickOutcome | PickFileOutcome): void => {
    switch (outcome.kind) {
      case 'cancelled':
        return;
      case 'denied':
        onNotice('photosBlocked');
        return;
      case 'invalid_selection':
        onNotice('onlyOne');
        return;
      case 'failed':
        onNotice('unreadable');
        return;
      case 'picked':
        break;
    }
    const [first, ...others] = 'item' in outcome ? [outcome.item] : outcome.items;
    if (others.length > 0) {
      upload.release(others.map(sourceOf));
      onNotice('onlyOne');
    }
    remove();
    start(chosen(way, first));
  };

  const handOver = (messageKey: string): LocalAttachment | null => {
    if (held?.status !== 'ready' || held.file === null) return null;
    const { kind, name, file, prepared, still, durationMs } = held;
    const local: LocalAttachment = {
      kind,
      name,
      contentType: file.contentType,
      uri: file.previewUri,
      size: file.size,
      // A browser that could not read a video answers 0 for its sides.
      width: prepared === null || prepared.width === 0 ? null : prepared.width,
      height: prepared === null || prepared.height === 0 ? null : prepared.height,
      durationMs,
      ...(still === null ? {} : { still: { uri: still.previewUri, size: still.size } }),
    };
    keepLocalFile(messageKey, local, filesOf(held));
    handed = { messageKey, held };
    show(null);
    return local;
  };

  return {
    get: () => held,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    pick: (kind) => {
      const isSameSession = holdSession();
      const choosing =
        kind === 'photo'
          ? upload.pickAvatarPhoto()
          : kind === 'video'
            ? upload.pickVideo()
            : upload.pickFile(way === 'private' ? ANY_FILE : FILE_CONTENT_TYPES);
      choosing.then(
        (outcome) => {
          if (isOpen && isSameSession()) take(outcome);
          else if (outcome.kind === 'picked') {
            upload.release(('item' in outcome ? [outcome.item] : outcome.items).map(sourceOf));
          }
        },
        () => {
          if (isOpen) onNotice('unreadable');
        },
      );
    },
    take,
    takeOff: () => {
      if (run === null) {
        remove();
        return;
      }
      halt();
      change({ status: 'stopped', progress: null });
    },
    retry: () => {
      if (held?.status === 'stopped' || held?.status === 'failed') start(held);
    },
    handOff: (messageKey) => {
      const ticket = held?.ticket ?? null;
      const local = ticket === null ? null : handOver(messageKey);
      if (ticket === null || local === null) return null;
      return { ...local, uploadId: ticket.uploadId, uploadKey: ticket.key };
    },
    handOver,
    giveBack: (messageKey) => {
      const was = handed?.messageKey === messageKey ? handed.held : null;
      handed = null;
      if (was === null || held !== null || !isOpen || localFileOf(messageKey) === null) {
        releaseLocalFile(messageKey);
        return;
      }
      takeBackLocalFile(messageKey);
      show(was);
    },
    tell: (listener) => {
      onNotice = listener;
    },
    begin: () => {
      isOpen = true;
      const stopHearing = onSessionEnd(remove);
      return () => {
        isOpen = false;
        stopHearing();
        remove();
      };
    },
  };
}
