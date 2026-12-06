import type { ColorToken } from '@/ui/tokens';

import type { FundingPointerProps } from './funding-pointer';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  default: {
    text: 'Funding on record for 2025-26. See funding.',
    href: '/c/dana-fixture/funding',
    testID: 'gallery.funding-pointer-default',
  },
} as const satisfies Readonly<Record<string, FundingPointerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
