import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { ZipFieldProps } from './zip-field';

const nothing = (): void => undefined;

const BASE: Omit<ZipFieldProps, 'testID'> = {
  label: 'ZIP code',
  value: '',
  onChangeText: nothing,
  submitLabel: 'Explore offices',
  onSubmit: nothing,
};
const INVALID = 'Enter a 5-digit ZIP code.';

export const STATES = {
  empty: { ...BASE, testID: 'gallery.zip-field-empty' },
  focused: { ...BASE, testID: 'gallery.zip-field-focused' },
  filled: { ...BASE, value: '00501', testID: 'gallery.zip-field-filled' },
  beside: { ...BASE, form: 'beside', testID: 'gallery.zip-field-beside' },
  busy: { ...BASE, value: '00501', busy: true, testID: 'gallery.zip-field-busy' },
  invalid: { ...BASE, value: '005', error: INVALID, testID: 'gallery.zip-field-invalid' },
  failed: {
    ...BASE,
    value: '00501',
    error: 'Could not load. Try again.',
    testID: 'gallery.zip-field-failed',
  },
} as const satisfies Readonly<Record<string, ZipFieldProps>>;

/** What no prop can say: the ring of a focused field. */
export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  focused: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
