import type { ColorToken } from '@/ui/tokens';

import type { PetitionTrackerProps } from './petition-tracker';
import type { InteractionPreviewState } from './pressable';

const DUE = 'Due Fri, Nov 27';
const EDIT = 'Update count';
const NEEDED = { text: '85', about: false };

const edit = (): void => undefined;

export const STATES = {
  partway: {
    collected: 61,
    needed: NEEDED,
    neededCount: 85,
    label: '61 of 85 signatures collected. Due Fri, Nov 27.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-partway',
  },
  none: {
    collected: 0,
    needed: NEEDED,
    neededCount: 85,
    label: '0 of 85 signatures collected. Due Fri, Nov 27.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-none',
  },
  complete: {
    collected: 85,
    needed: NEEDED,
    neededCount: 85,
    label: '85 of 85 signatures collected. Due Fri, Nov 27.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-complete',
  },
  // More than needed: the bar is full and the figure is the true count.
  over: {
    collected: 92,
    needed: NEEDED,
    neededCount: 85,
    label: '92 of 85 signatures collected. Due Fri, Nov 27.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-over',
  },
  // An estimated need says "about".
  about: {
    collected: 61,
    needed: { text: '150', about: true },
    neededCount: 150,
    label: '61 of about 150 signatures collected. Due Fri, Nov 27.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-about',
  },
  // Nobody knows the need: the count alone, the unknown tag and no bar.
  unknown: {
    collected: 61,
    needed: { text: null, about: false },
    neededCount: null,
    label: '61 signatures collected. The number needed is not known yet.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-unknown',
  },
  noDueLine: {
    collected: 61,
    needed: NEEDED,
    neededCount: 85,
    label: '61 of 85 signatures collected.',
    dueLine: null,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-no-due-line',
  },
  large: {
    collected: 12400,
    needed: { text: '15,000', about: false },
    neededCount: 15000,
    label: '12,400 of 15,000 signatures collected. Due Fri, Nov 27.',
    dueLine: DUE,
    onEdit: edit,
    editLabel: EDIT,
    testID: 'gallery.petition-tracker-large',
  },
} as const satisfies Readonly<Record<string, PetitionTrackerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
