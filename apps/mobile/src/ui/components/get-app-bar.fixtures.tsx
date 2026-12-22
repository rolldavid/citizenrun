import type { ColorToken } from '@/ui/tokens';

import type { GetAppBarProps } from './get-app-bar';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

export const STATES = {
  default: {
    text: 'Deadline alerts, the camera and one-tap calendar are in the app.',
    buttonLabel: 'Get the app',
    onGetApp: press,
    onClose: press,
    testID: 'gallery.get-app-bar-default',
  },
  // A line no narrow window holds: it ends in an ellipsis before the button.
  longText: {
    text: 'Deadline alerts for every office you follow, the camera, video, messages and one-tap calendar are all in the app, and it is free to download.',
    buttonLabel: 'Get the app',
    onGetApp: press,
    onClose: press,
    testID: 'gallery.get-app-bar-long-text',
  },
} as const satisfies Readonly<Record<string, GetAppBarProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
