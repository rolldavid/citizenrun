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

const slideSizes = {
  square: { width: 1080, height: 1080 },
  portrait: { width: 1080, height: 1350 },
} as const;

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
  | { type: 'textAdded'; item: CreateMediaItem } // a text slide, at the end
  | { type: 'edited'; media: readonly CreateMediaItem[] } // the studio's words and order
  | { type: 'untagged'; media: readonly CreateMediaItem[] } // the stickers of a tag went with it
  | { type: 'invalid'; reason: 'mixed' | 'several_videos' }
  | { type: 'denied'; source: 'library' | 'camera'; state: PermissionState }
  | { type: 'ratio'; ratio: CreateState['ratio'] }
  | { type: 'crop'; id: string; rect: CropRectInput }
  | { type: 'removed'; id: string }
  | { type: 'prepared' }
  | { type: 'prepareRefused'; reason: 'photo_too_large' | 'unsupported_format' | 'prepare_failed' }
  | { type: 'back' }
  | { type: 'askDiscard' } // a refused post is to take the place of this one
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

/** True for a text slide: words on a background, with no photo behind them. */
export function isTextSlide(item: CreateMediaItem): boolean {
  return item.slide != null && item.slide.background !== null;
}

/**
 * True when leaving would lose nothing a person made: no photo, no video and no word. How an empty
 * slide looks, its color, its font or its shape, is a press or two and no work.
 */
export function losesNothing(media: readonly CreateMediaItem[]): boolean {
  return media.every(
    (item) => isTextSlide(item) && item.slide?.boxes.every((box) => box.text.trim() === ''),
  );
}

/** The canvas of a text slide in the post's one ratio. */
export function textSlideSize(ratio: CreateState['ratio']): { width: number; height: number } {
  return slideSizes[ratio];
}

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

function textAdded(state: CreateState, item: CreateMediaItem): CreateState {
  if (state.media.some((other) => other.kind === 'video')) {
    return withFailure(state, 'photos_or_video');
  }
  if (state.media.length >= LIMITS.photosPerPost) return withFailure(state, 'too_many_photos');
  return { ...state, stage: 'crop', media: [...state.media, item], failure: null };
}

function withRatio(state: CreateState, ratio: CreateState['ratio']): CreateState {
  const media = state.media.map((item) => {
    // One ratio per post: every photo is cropped again from the centre (D-175), and a text slide
    // takes the new shape.
    if (isTextSlide(item)) return { ...item, ...textSlideSize(ratio) };
    return item.crop === null ? item : { ...item, crop: null };
  });
  return { ...state, ratio, media };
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
      return withRatio(state, event.ratio);
    case 'textAdded':
      return textAdded(state, event.item);
    case 'edited':
      return state.stage === 'crop' ? { ...state, media: event.media } : state;
    case 'untagged':
      return { ...state, media: event.media };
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
    case 'askDiscard':
      return { ...state, confirmDiscard: true };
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
