import type { ColorToken } from '@/ui/tokens';

import type { PageDotsProps } from './page-dots';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  first: { count: 4, index: 0, testID: 'gallery.page-dots-first' },
  middle: { count: 4, index: 2, testID: 'gallery.page-dots-middle' },
  ten: { count: 10, index: 9, testID: 'gallery.page-dots-ten' },
} as const satisfies Readonly<Record<string, PageDotsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
