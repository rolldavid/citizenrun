import { useEffect, useRef } from 'react';

import type { PermissionState } from '@/platform/shared';
import type {
  CropRect,
  FileDropOptions,
  PickFileOutcome,
  PickOutcome,
  PickedFile,
  PickedPhoto,
  PickedVideo,
  PrepareOutcome,
  SendOutcome,
  SendProgress,
  UploadModule,
} from '@/platform/upload/types';

type UploadOp =
  | 'pickAvatarPhoto'
  | 'preparePhoto'
  | 'send'
  | 'release'
  | 'pickPostMedia'
  | 'capture'
  | 'getCameraPermission'
  | 'requestCameraPermission'
  | 'prepareVideo'
  | 'pickVideo'
  | 'pickFile';

/** Never bytes, URIs, URLs, fields or keys: `kind` and `size` are null where a call has neither. */
export type UploadFakeCall =
  | { op: UploadOp; kind: 'photo' | 'video' | 'file' | null; size: number | null }
  | { op: 'useFileDrop'; enabled: boolean };

type UploadCapabilities = {
  captureSupported: boolean;
  dropSupported: boolean;
  videoCompressionSupported: boolean;
};

/** The fake's stand-in size of a picked photo whose size the picker did not report. */
const UNKNOWN_SIZE = 100_000;
/** The fake's stand-in size of a picked video whose size the picker did not report. */
const UNKNOWN_VIDEO_SIZE = 1_000_000;
/** The widest and tallest a fake prepared photo is. */
const MAX_SIDE = 1080;

const DEFAULT_CAPABILITIES: UploadCapabilities = {
  captureSupported: true,
  dropSupported: false,
  videoCompressionSupported: true,
};

type VideoRejection = Extract<PrepareOutcome, { kind: 'rejected' }>['reason'];

const calls: UploadFakeCall[] = [];
const picks: PickOutcome[] = [];
const postPicks: PickOutcome[] = [];
const videoPicks: PickOutcome[] = [];
const filePicks: PickFileOutcome[] = [];
const captures: PickOutcome[] = [];
const sends: SendOutcome[] = [];
const state: {
  prepare: PrepareOutcome | null;
  videoRejection: VideoRejection | null;
  progress: readonly SendProgress[] | null;
  capabilities: UploadCapabilities;
  cameraPermission: PermissionState;
  cameraRequest: PermissionState;
  dragging: boolean;
  drop: FileDropOptions | null;
} = {
  prepare: null,
  videoRejection: null,
  progress: null,
  capabilities: { ...DEFAULT_CAPABILITIES },
  cameraPermission: 'undetermined',
  cameraRequest: 'granted',
  dragging: false,
  drop: null,
};

function preparedFrom(item: PickedPhoto, crop: CropRect | null): PrepareOutcome {
  const width = crop ? crop.width : item.width;
  const height = crop ? crop.height : item.height;
  const scale = Math.min(1, MAX_SIDE / width, MAX_SIDE / height);
  return {
    kind: 'ready',
    file: {
      kind: 'photo',
      contentType: 'image/jpeg',
      size: item.fileSize ?? UNKNOWN_SIZE,
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      durationMs: null,
      previewUri: item.previewUri,
    },
  };
}

function preparedVideoFrom(item: PickedVideo): PrepareOutcome {
  if (state.videoRejection !== null) {
    return { kind: 'rejected', reason: state.videoRejection };
  }
  return {
    kind: 'ready',
    file: {
      kind: 'video',
      contentType: 'video/mp4',
      size: item.fileSize ?? UNKNOWN_VIDEO_SIZE,
      width: item.width,
      height: item.height,
      durationMs: item.durationMs,
      previewUri: item.previewUri,
    },
  };
}

function kindOf(contentType: string): 'photo' | 'video' | 'file' {
  if (contentType.startsWith('image/')) return 'photo';
  return contentType.startsWith('video/') ? 'video' : 'file';
}

function useFileDrop(opts: FileDropOptions): {
  dragging: boolean;
} {
  const { enabled } = opts;
  const recorded = useRef<boolean | null>(null);
  useEffect(() => {
    if (recorded.current !== enabled) {
      recorded.current = enabled;
      calls.push({ op: 'useFileDrop', enabled });
    }
  }, [enabled]);
  // The latest callback, registered in an effect so an unmounted hook is never called.
  useEffect(() => {
    const current = opts;
    state.drop = current;
    return () => {
      if (state.drop === current) {
        state.drop = null;
      }
    };
  });
  return { dragging: state.dragging };
}

export const upload: UploadModule = {
  pickAvatarPhoto: () => {
    calls.push({ op: 'pickAvatarPhoto', kind: null, size: null });
    return Promise.resolve(picks.shift() ?? { kind: 'cancelled' });
  },
  preparePhoto: (item, { crop }) => {
    const outcome = state.prepare ?? preparedFrom(item, crop);
    calls.push({
      op: 'preparePhoto',
      kind: item.kind,
      size: outcome.kind === 'ready' ? outcome.file.size : null,
    });
    return Promise.resolve(outcome);
  },
  send: (file, ticket, { onProgress, signal }) => {
    calls.push({ op: 'send', kind: kindOf(file.contentType), size: file.size });
    if (signal.aborted) {
      return Promise.resolve({ kind: 'cancelled' });
    }
    for (const step of state.progress ?? [{ sentBytes: file.size, totalBytes: file.size }]) {
      onProgress(step);
    }
    return Promise.resolve(sends.shift() ?? { kind: 'sent', key: ticket.key });
  },
  release: () => {
    calls.push({ op: 'release', kind: null, size: null });
  },
  get captureSupported() {
    return state.capabilities.captureSupported;
  },
  get dropSupported() {
    return state.capabilities.dropSupported;
  },
  get videoCompressionSupported() {
    return state.capabilities.videoCompressionSupported;
  },
  pickPostMedia: () => {
    calls.push({ op: 'pickPostMedia', kind: null, size: null });
    return Promise.resolve(postPicks.shift() ?? { kind: 'cancelled' });
  },
  pickVideo: () => {
    calls.push({ op: 'pickVideo', kind: null, size: null });
    return Promise.resolve(videoPicks.shift() ?? { kind: 'cancelled' });
  },
  pickFile: () => {
    calls.push({ op: 'pickFile', kind: null, size: null });
    return Promise.resolve(filePicks.shift() ?? { kind: 'cancelled' });
  },
  capture: (mode) => {
    calls.push({ op: 'capture', kind: mode, size: null });
    return Promise.resolve(captures.shift() ?? { kind: 'cancelled' });
  },
  getCameraPermission: () => {
    calls.push({ op: 'getCameraPermission', kind: null, size: null });
    return Promise.resolve(state.cameraPermission);
  },
  requestCameraPermission: () => {
    calls.push({ op: 'requestCameraPermission', kind: null, size: null });
    state.cameraPermission = state.cameraRequest;
    return Promise.resolve(state.cameraRequest);
  },
  prepareVideo: (item, { onProgress, signal }) => {
    if (signal.aborted) {
      calls.push({ op: 'prepareVideo', kind: item.kind, size: null });
      return Promise.resolve({ kind: 'cancelled' });
    }
    const outcome = state.prepare ?? preparedVideoFrom(item);
    calls.push({
      op: 'prepareVideo',
      kind: item.kind,
      size: outcome.kind === 'ready' ? outcome.file.size : null,
    });
    if (outcome.kind === 'ready') {
      onProgress(0.5);
      onProgress(1);
    }
    return Promise.resolve(outcome);
  },
  useFileDrop,
};

export const uploadFake = {
  calls: calls as readonly UploadFakeCall[],
  /** Queues the answer of the next avatar pick; an empty queue answers cancelled. */
  scriptPick: (outcome: PickOutcome): void => {
    picks.push(outcome);
  },
  /** Queues the answer of the next pickPostMedia; an empty queue answers cancelled. */
  scriptPickPostMedia: (outcome: PickOutcome): void => {
    postPicks.push(outcome);
  },
  /** Queues the answer of the next pickVideo; an empty queue answers cancelled. */
  scriptPickVideo: (outcome: PickOutcome): void => {
    videoPicks.push(outcome);
  },
  /** Queues the answer of the next pickFile; an empty queue answers cancelled. */
  scriptPickFile: (outcome: PickFileOutcome): void => {
    filePicks.push(outcome);
  },
  /** Queues the answer of the next capture; an empty queue answers cancelled. */
  scriptCapture: (outcome: PickOutcome): void => {
    captures.push(outcome);
  },
  /** Calls the latest onDrop of a mounted useFileDrop while it is enabled. */
  emitDrop: (outcome: PickOutcome): void => {
    if (state.drop?.enabled === true) {
      state.drop.onDrop(outcome);
    }
  },
  /** Calls the latest onFile of a mounted useFileDrop while it is enabled. */
  emitFile: (file: PickedFile): void => {
    if (state.drop?.enabled === true) state.drop.onFile?.(file);
  },
  /** What the mounted useFileDrop was asked for; null while none is mounted. */
  drop: (): { enabled: boolean; pastes: boolean; guards: boolean } | null =>
    state.drop === null
      ? null
      : {
          enabled: state.drop.enabled,
          pastes: state.drop.pastes === true,
          guards: state.drop.guards === true,
        },
  /** What useFileDrop answers for `dragging` (default false). */
  setDragging: (dragging: boolean): void => {
    state.dragging = dragging;
  },
  /** The camera permission getCameraPermission answers (default undetermined) and what a request makes it (default granted). */
  scriptCameraPermission: (current: PermissionState, onRequest?: PermissionState): void => {
    state.cameraPermission = current;
    if (onRequest !== undefined) {
      state.cameraRequest = onRequest;
    }
  },
  /** The answer of every preparePhoto and prepareVideo call until reset; by default a ready file made from the item. */
  scriptPrepare: (outcome: PrepareOutcome): void => {
    state.prepare = outcome;
  },
  /** The reason every prepareVideo is rejected with until reset. */
  scriptVideoRejection: (reason: VideoRejection): void => {
    state.videoRejection = reason;
  },
  /** The progress steps every send reports until reset; by default one step at the file's full size. */
  scriptSendProgress: (steps: readonly SendProgress[]): void => {
    state.progress = [...steps];
  },
  /** Queues the answer of the next send; an empty queue answers sent with the ticket's key. */
  scriptSend: (outcome: SendOutcome): void => {
    sends.push(outcome);
  },
  setCapabilities: (flags: Partial<UploadCapabilities>): void => {
    state.capabilities = { ...state.capabilities, ...flags };
  },
  reset: (): void => {
    calls.length = 0;
    picks.length = 0;
    postPicks.length = 0;
    videoPicks.length = 0;
    filePicks.length = 0;
    captures.length = 0;
    sends.length = 0;
    state.prepare = null;
    state.videoRejection = null;
    state.progress = null;
    state.capabilities = { ...DEFAULT_CAPABILITIES };
    state.cameraPermission = 'undetermined';
    state.cameraRequest = 'granted';
    state.dragging = false;
    state.drop = null;
  },
};
