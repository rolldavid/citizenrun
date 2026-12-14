import type { ColorToken } from '@/ui/tokens';

import type { LargerBillsProps } from './larger-bills';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  one: { lines: ['3 larger or mixed bills touch this topic. They are listed, not counted.'] },
  // A second line, as a newer server may send one: each line stands under the one before it.
  two: {
    lines: [
      '1 larger or mixed bill touches this topic. It is listed, not counted.',
      'Did not vote on 2 more.',
    ],
  },
} as const satisfies Readonly<Record<string, LargerBillsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
