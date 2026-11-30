import type { ColorToken } from '@/ui/tokens';

import type { ChipProps } from './chip';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

const MINE = 'My issues';
const MORE = 'More';

export const STATES = {
  md: { label: MINE, onPress: press, testID: 'gallery.chip-md' },
  mdSelected: { label: MINE, selected: true, onPress: press, testID: 'gallery.chip-md-selected' },
  // One of the minimum-pay choices.
  sm: { label: '$10,000', size: 'sm', onPress: press, testID: 'gallery.chip-sm' },
  smSelected: {
    label: '$10,000',
    size: 'sm',
    selected: true,
    onPress: press,
    testID: 'gallery.chip-sm-selected',
  },
  // A chosen tag: the close icon is a target of its own.
  removable: {
    label: 'Fixture tag',
    size: 'sm',
    onPress: press,
    onRemove: press,
    removeLabel: 'Remove Fixture tag',
    testID: 'gallery.chip-removable',
  },
  // Display only: no target.
  display: { label: MINE, testID: 'gallery.chip-display' },
  // As a chip of a chip row.
  radio: {
    label: MINE,
    role: 'radio',
    selected: false,
    onPress: press,
    testID: 'gallery.chip-radio',
  },
  // The chip that ends a row and opens the rest of it.
  more: {
    label: MORE,
    role: 'button',
    expanded: false,
    onPress: press,
    testID: 'gallery.chip-more',
  },
  // Open, and holding the chosen chip.
  moreHolding: {
    label: MORE,
    role: 'button',
    selected: true,
    expanded: true,
    onPress: press,
    testID: 'gallery.chip-more-holding',
  },
  // A label that takes a second line where the row is narrow: the chip grows.
  long: {
    label: 'Offices that fit around a full-time job',
    onPress: press,
    testID: 'gallery.chip-long',
  },
  mdHover: { label: MINE, onPress: press, testID: 'gallery.chip-md-hover' },
  mdPressed: { label: MINE, onPress: press, testID: 'gallery.chip-md-pressed' },
  mdFocus: { label: MINE, onPress: press, testID: 'gallery.chip-md-focus' },
} as const satisfies Readonly<Record<string, ChipProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  mdHover: { hovered: true },
  mdPressed: { pressed: true },
  mdFocus: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
