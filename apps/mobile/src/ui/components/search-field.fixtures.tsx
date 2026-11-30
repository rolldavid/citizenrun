import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { SearchFieldProps } from './search-field';

const change = (): void => undefined;

const EMPTY = {
  label: 'Search',
  placeholder: 'Offices, people, places',
  value: '',
  onChangeText: change,
} as const;

/** A question someone might type: an invented one. */
const QUESTION = 'who sets electric rates?';

export const STATES = {
  empty: { ...EMPTY, testID: 'gallery.search-field-empty' },
  filled: { ...EMPTY, value: QUESTION, testID: 'gallery.search-field-filled' },
  busy: { ...EMPTY, value: QUESTION, busy: true, testID: 'gallery.search-field-busy' },
  disabled: { ...EMPTY, disabled: true, testID: 'gallery.search-field-disabled' },
  // The one specimen that takes `/`: two fields holding the key at once are an error.
  withShortcut: { ...EMPTY, slashShortcut: true, testID: 'gallery.search-field-with-shortcut' },
} as const satisfies Readonly<Record<string, SearchFieldProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
