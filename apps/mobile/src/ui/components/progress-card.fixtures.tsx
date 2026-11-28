import type { ColorToken } from '@/ui/tokens';

import { DeadlineRing } from './deadline-ring';
import type { InteractionPreviewState } from './pressable';
import type { ProgressCardProps } from './progress-card';
import { ProgressRing } from './progress-ring';

export const STATES = {
  // The office page's filing section: the days left, with the date they run to.
  deadline: {
    ring: <DeadlineRing daysLeft={12} />,
    figure: '12',
    words: 'days until filing closes',
    date: 'Fri, Nov 20, 2026',
    testID: 'gallery.progress-card-deadline',
  },
  // A run plan's progress: the ring says the steps, the words say what is next.
  steps: {
    ring: (
      <ProgressRing
        value={2}
        max={5}
        centre={{ figure: '2 of 5', words: 'steps done' }}
        accessibilityLabel="Run plan: 2 of 5 steps done"
      />
    ),
    figure: null,
    words: 'Next: collect 40 signatures.',
    date: null,
  },
  long: {
    ring: <DeadlineRing daysLeft={42} />,
    figure: '42',
    words: 'days until filing closes for the Wren County Board of Equalization',
    date: 'Mon, Dec 21, 2026 at 5:00 pm Pacific',
  },
} as const satisfies Readonly<Record<string, ProgressCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
