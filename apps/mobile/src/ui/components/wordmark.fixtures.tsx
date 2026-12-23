import { size } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { WordmarkProps } from './wordmark';

export const STATES = {
  wordmarkAppBar: { capHeight: size.wordmarkCap.appBar },
  wordmarkRail: { capHeight: size.wordmarkCap.rail },
  wordmarkMinimum: { capHeight: size.wordmarkCap.minimum },
  inverse: { capHeight: size.wordmarkCap.rail, tone: 'inverse' },
} as const satisfies Readonly<Record<string, WordmarkProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  inverse: 'inverseBg',
};
