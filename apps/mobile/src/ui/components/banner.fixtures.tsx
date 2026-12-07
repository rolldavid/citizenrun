import type { ColorToken } from '@/ui/tokens';

import type { BannerProps } from './banner';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

export const STATES = {
  suspended: {
    kind: 'warning',
    text: 'Your account is suspended. You can read, but you cannot post.',
    action: { label: 'Appeal', onPress: press, testID: 'gallery.banner-suspended-action' },
    testID: 'gallery.banner-suspended',
  },
  paused: {
    kind: 'info',
    text: 'Posting is paused for now.',
    testID: 'gallery.banner-paused',
  },
  safety: {
    kind: 'warning',
    text: 'The safety registrations are not done yet.',
    action: { label: 'Mark as done', onPress: press, testID: 'gallery.banner-safety-action' },
    testID: 'gallery.banner-safety',
  },
  // 200 characters: the sentence wraps and the button keeps its place.
  long: {
    kind: 'warning',
    text: 'Your account is suspended until Saturday because 3 of your posts broke our content policy. You can read, search and follow, but you cannot post, comment or send messages. You can appeal this one time.',
    action: { label: 'Appeal', onPress: press, testID: 'gallery.banner-long-action' },
    testID: 'gallery.banner-long',
  },
} as const satisfies Readonly<Record<string, BannerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
