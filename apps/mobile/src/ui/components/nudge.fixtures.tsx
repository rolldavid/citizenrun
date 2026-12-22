import type { ColorToken } from '@/ui/tokens';

import type { NudgeProps } from './nudge';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

export const STATES = {
  default: {
    text: 'Get deadline alerts on your phone.',
    buttonLabel: 'Get the app',
    onPress: press,
    onDismiss: press,
    testID: 'gallery.nudge-default',
  },
  // A sentence that wraps: the row grows with it and the two buttons keep their place.
  longText: {
    text: 'Get an alert on your phone the day a filing deadline changes for any office you follow in Wren County or the City of Alder.',
    buttonLabel: 'Get the app',
    onPress: press,
    onDismiss: press,
    testID: 'gallery.nudge-long-text',
  },
} as const satisfies Readonly<Record<string, NudgeProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
