import type { ColorToken } from '@/ui/tokens';

import type { DropZoneProps } from './drop-zone';
import type { InteractionPreviewState } from './pressable';

const choose = (): void => undefined;

const IDLE = {
  title: 'Drag photos or a video here',
  helper: 'Up to 10 photos, or one video up to 60 seconds.',
  chooseLabel: 'Choose photos or a video',
  onChoose: choose,
  active: false,
} as const;

export const STATES = {
  idle: { ...IDLE, testID: 'gallery.drop-zone-idle' },
  // A file is over the page: the edge alone changes.
  active: { ...IDLE, active: true, testID: 'gallery.drop-zone-active' },
  // 120 characters: the title wraps inside the block.
  longText: {
    ...IDLE,
    title:
      'Drag the photos of the meeting or the video of the public comment here, or choose them from this computer to begin today',
    testID: 'gallery.drop-zone-long-text',
  },
} as const satisfies Readonly<Record<string, DropZoneProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
