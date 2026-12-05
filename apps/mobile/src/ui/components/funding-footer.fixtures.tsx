import type { ColorToken } from '@/ui/tokens';

import type { FundingFooterProps } from './funding-footer';
import type { InteractionPreviewState } from './pressable';

const LIMITS =
  'This list shows who gave, passed on or spent. Committees often give to people who already share their views. It does not show why anyone voted as they did.';

export const STATES = {
  plain: { text: LIMITS, note: null, testID: 'gallery.funding-footer-plain' },
  withNote: {
    text: LIMITS,
    note: 'Some lines need a newer version of the app.',
    testID: 'gallery.funding-footer-with-note',
  },
} as const satisfies Readonly<Record<string, FundingFooterProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
