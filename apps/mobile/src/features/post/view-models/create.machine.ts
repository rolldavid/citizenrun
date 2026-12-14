import { assertNever, LIMITS } from '@citizenrun/shared';

import type { PermissionState } from '@/platform/upload';

import type { CreateFailure, CreateMediaItem } from './create.types';

// SCR-create's stages as a pure reducer. The hook keeps the picked files beside it by item id and
// releases what a transition drops.

export type CreateState = {
  stage: 'pick' | 'crop' | 'details';
  media: readonly CreateMediaItem[];
  ratio: 'square' | 'portrait';
  failure: CreateFailure | null;
  confirmDiscard: boolean;
};

export type CropRectInput = { x: number; y: number; width: number; height: number };

export type CreateEvent =
  // a pick of photos or of one video; webVideoBlocked: the web-video switch is off and the device cannot compress
  | {
      type: 'picked';
      items: readonly CreateMediaItem[];
      truncated: boolean;
      webVideoBlocked: boolean;
    }
  | { type: 'added'; items: readonly CreateMediaItem[] } // C-MediaStrip's add cell
  | { type: 'invalid'; reason: 'mixed' | 'several_videos' }
  | { type: 'denied'; source: 'library' | 'camera'; state: PermissionState }
  | { type: 'ratio'; ratio: CreateState['ratio'] }
  | { type: 'crop'; id: string; rect: CropRectInput }
  | { type: 'removed'; id: string }
  | { type: 'prepared' }
  | { type: 'prepareRefused'; reason: 'photo_too_large' | 'unsupported_format' | 'prepare_failed' }
  | { type: 'back' }
  | { type: 'keepEditing' }
  | { type: 'failure'; failure: CreateFailure }
  | { type: 'clearFailure' };

/** Nothing picked; the cropper opens at 4:5. */
export const initialCreateState: CreateState = {
  stage: 'pick',
  media: [],
  ratio: 'portrait',
  failure: null,
  confirmDiscard: false,
};

function withFailure(state: CreateState, failure: CreateFailure | null): CreateState {
  return { ...state, failure };
}

function picked(state: CreateState, event: Extract<CreateEvent, { type: 'picked' }>): CreateState {
  const [first] = event.items;
  if (first === undefined) return state;
  if (first.kind === 'video') {
    if (event.webVideoBlocked) return withFailure(state, 'web_video_paused');
    if (first.durationMs !== null && first.durationMs > LIMITS.videoSeconds * 1000) {
      return withFailure(state, 'video_too_long');
    }
    return { ...state, stage: 'details', media: [{ ...first, crop: null }], failure: null };
  }
  const photos = event.items
    .filter((item) => item.kind === 'photo')
    .slice(0, LIMITS.photosPerPost)
    .map((item) => ({ ...item, crop: null }));
  const dropped = event.truncated || photos.length < event.items.length;
  return { ...state, stage: 'crop', media: photos, failure: dropped ? 'too_many_photos' : null };
}

function added(state: CreateState, items: readonly CreateMediaItem[]): CreateState {
  if (items.length === 0) return state;
  if (
    items.some((item) => item.kind === 'video') ||
    state.media.some((item) => item.kind === 'video')
  ) {
    return withFailure(state, 'photos_or_video');
  }
  const room = Math.max(0, LIMITS.photosPerPost - state.media.length);
  const kept = items.slice(0, room).map((item) => ({ ...item, crop: null }));
  return {
    ...state,
    media: [...state.media, ...kept],
    failure: kept.length < items.length ? 'too_many_photos' : null,
  };
}

function removed(state: CreateState, id: string): CreateState {
  const media = state.media.filter((item) => item.id !== id);
  if (media.length === state.media.length) return state;
  return media.length === 0 ? { ...state, stage: 'pick', media } : { ...state, media };
}

function back(state: CreateState): CreateState {
  switch (state.stage) {
    case 'pick':
      return state;
    case 'crop':
      return { ...state, confirmDiscard: true };
    case 'details':
      return state.media.some((item) => item.kind === 'video')
        ? { ...state, confirmDiscard: true }
        : { ...state, stage: 'crop' };
    default:
      return assertNever(state.stage);
  }
}

export function createReducer(state: CreateState, event: CreateEvent): CreateState {
  switch (event.type) {
    case 'picked':
      return picked(state, event);
    case 'added':
      return added(state, event.items);
    case 'invalid':
      return withFailure(state, 'photos_or_video');
    case 'denied':
      if (event.source === 'library') return withFailure(state, 'photos_blocked');
      return withFailure(state, event.state === 'blocked' ? 'camera_blocked' : 'camera_denied');
    case 'ratio':
      // One ratio per post: every photo is cropped again from the centre (D-175).
      return {
        ...state,
        ratio: event.ratio,
        media: state.media.map((item) => (item.crop === null ? item : { ...item, crop: null })),
      };
    case 'crop':
      return {
        ...state,
        media: state.media.map((item) =>
          item.id === event.id ? { ...item, crop: { ...event.rect } } : item,
        ),
      };
    case 'removed':
      return removed(state, event.id);
    case 'prepared':
      return { ...state, stage: 'details', failure: null };
    case 'prepareRefused':
      return { ...state, stage: 'crop', failure: event.reason };
    case 'back':
      return back(state);
    case 'keepEditing':
      return { ...state, confirmDiscard: false };
    case 'failure':
      return withFailure(state, event.failure);
    case 'clearFailure':
      return withFailure(state, null);
    default:
      return assertNever(event);
  }
}
