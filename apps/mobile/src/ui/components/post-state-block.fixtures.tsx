import type { ColorToken } from '@/ui/tokens';

import type { PostStateBlockProps } from './post-state-block';
import type { InteractionPreviewState } from './pressable';

const retry = (): void => undefined;

export const STATES = {
  // The post's own skeleton, with one line at its bottom left.
  processing: {
    state: 'processing',
    text: 'Processing',
    testID: 'gallery.post-state-block-processing',
  },
  held: {
    state: 'held',
    text: 'Being reviewed. Only you can see this for now.',
    testID: 'gallery.post-state-block-held',
  },
  removed: {
    state: 'removed',
    text: 'This post was removed for breaking the content policy.',
    testID: 'gallery.post-state-block-removed',
  },
  // The error notice, with the button that tries again.
  failed: {
    state: 'failed',
    text: 'We could not process this post.',
    onRetry: retry,
    testID: 'gallery.post-state-block-failed',
  },
  failedNoRetry: {
    state: 'failed',
    text: 'We could not process this post.',
    testID: 'gallery.post-state-block-failed-no-retry',
  },
  // A sentence of 200 characters wraps inside the box.
  longText: {
    state: 'failed',
    text: 'We could not process this post because the video stopped uploading partway through, so nothing was published and nobody else can see it. Check your connection, then try again when you are ready to go.',
    onRetry: retry,
    testID: 'gallery.post-state-block-long-text',
  },
} as const satisfies Readonly<Record<string, PostStateBlockProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
