import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import type { NewPostsPillProps } from './new-posts-pill';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

export const STATES = {
  visible: {
    label: FIXTURE_CHROME_STRINGS.newPosts,
    onPress: press,
    visible: true,
    testID: 'gallery.new-posts-pill-visible',
  },
  // Nothing is drawn.
  hidden: {
    label: FIXTURE_CHROME_STRINGS.newPosts,
    onPress: press,
    visible: false,
    testID: 'gallery.new-posts-pill-hidden',
  },
} as const satisfies Readonly<Record<string, NewPostsPillProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
