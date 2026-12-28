import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { QuietRowProps } from './quiet-row';

const press = (): void => undefined;

export const STATES = {
  row: {
    label: 'Job',
    text: 'Certified public accountant',
    name: 'Job: Certified public accountant',
    onPress: press,
    testID: 'gallery.quiet-row-row',
  },
  // Words that need more than one line are never cut.
  longText: {
    label: 'Education',
    text: 'Doctor of Philosophy in the History of Land Records and Assessment, Fixture Consolidated University of Wren and the Lower Alder Vale, 1988 · 2 more',
    onPress: press,
    testID: 'gallery.quiet-row-long-text',
  },
  // One line among others, as high as its words.
  line: {
    label: null,
    text: 'Council president · Committee chair',
    form: 'line',
    onPress: press,
    testID: 'gallery.quiet-row-line',
  },
  // Under it how old it is, where nobody confirmed it since.
  lineNote: {
    label: null,
    text: 'Board president',
    note: 'Last confirmed Fri, Feb 3, 2023.',
    form: 'line',
    onPress: press,
    testID: 'gallery.quiet-row-line-note',
  },
  hover: {
    label: 'Military service',
    text: 'Captain, Fixture Coast Guard Reserve, 2001',
    onPress: press,
    testID: 'gallery.quiet-row-hover',
  },
  focus: {
    label: 'Military service',
    text: 'Captain, Fixture Coast Guard Reserve, 2001',
    onPress: press,
    testID: 'gallery.quiet-row-focus',
  },
} as const satisfies Readonly<Record<string, QuietRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  hover: { hovered: true },
  focus: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
