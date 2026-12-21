import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import type { GetAppCardProps } from './get-app-card';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

export const STATES = {
  card: {
    text: FIXTURE_CHROME_STRINGS.getApp,
    buttonLabel: FIXTURE_CHROME_STRINGS.getAppButton,
    onPress: press,
    testID: 'gallery.get-app-card-card',
  },
  // A line that wraps, at large text over several lines: the card grows with it.
  longText: {
    text: FIXTURE_CHROME_STRINGS.getAppLong,
    buttonLabel: FIXTURE_CHROME_STRINGS.getAppButton,
    onPress: press,
    testID: 'gallery.get-app-card-long-text',
  },
} as const satisfies Readonly<Record<string, GetAppCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
