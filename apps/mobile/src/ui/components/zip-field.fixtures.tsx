import type { ZipFieldProps } from './zip-field';

const nothing = (): void => undefined;

const BASE: ZipFieldProps = {
  label: 'ZIP code',
  value: '',
  onChangeText: nothing,
  submitLabel: 'Explore offices',
  onSubmit: nothing,
  testID: 'specimen.zip',
};

export const STATES = {
  empty: BASE,
  filled: { ...BASE, value: '00501' },
  busy: { ...BASE, value: '00501', busy: true },
  invalid: { ...BASE, value: '005', error: 'Enter a five-digit ZIP code.' },
  failed: { ...BASE, value: '00501', error: 'Could not load. Try again.' },
} satisfies Record<string, ZipFieldProps>;
