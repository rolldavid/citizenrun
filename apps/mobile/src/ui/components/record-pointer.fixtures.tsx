import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RecordPointerProps } from './record-pointer';

export const STATES = {
  default: {
    text: 'Voting record: 48 votes counted on 3 of your issues. See record.',
    href: '/c/dana-fixture/record',
    testID: 'gallery.record-pointer-default',
  },
  noIssues: {
    text: 'Voting record: 48 votes counted. See record.',
    href: '/c/dana-fixture/record',
    testID: 'gallery.record-pointer-no-issues',
  },
} as const satisfies Readonly<Record<string, RecordPointerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
