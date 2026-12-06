import type { ColorToken } from '@/ui/tokens';

import type { LabelChangeRowProps } from './label-change-row';
import type { InteractionPreviewState } from './pressable';

// Every committee and every change here is invented.
export const STATES = {
  labelChange: {
    date: 'Tuesday, December 1, 2026',
    subject: { label: 'Fixture Platform One', href: '/committees/C00000005' },
    line: 'Label changed on Tuesday, December 1, 2026: not a payment platform to a payment platform, reason: an upheld report.',
    testID: 'gallery.label-change-row-label-change',
  },
  correction: {
    date: 'Wednesday, November 18, 2026',
    subject: { label: 'Fixture Committee A PAC', href: '/committees/C00000001' },
    line: 'Corrected on Wednesday, November 18, 2026 after a report. The next data update will carry the correction.',
    testID: 'gallery.label-change-row-correction',
  },
  // On the subject's own page the entry names nothing.
  noSubject: {
    date: 'Wednesday, November 18, 2026',
    subject: null,
    line: 'Corrected on Wednesday, November 18, 2026 after a report. The next data update will carry the correction.',
    testID: 'gallery.label-change-row-no-subject',
  },
} as const satisfies Readonly<Record<string, LabelChangeRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
