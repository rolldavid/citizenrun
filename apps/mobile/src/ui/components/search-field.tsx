import { useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import type { TextInputInstance } from 'react-native';

import { useShortcut } from '@/ui/shortcuts';

import { TextField } from './text-field';
import type { TextFieldProps } from './text-field';

export type SearchFieldProps = Omit<
  TextFieldProps,
  'kind' | 'leadingIcon' | 'status' | 'statusText' | 'ref' | 'leadingIconBusy'
> & {
  /** The search is running: the search icon shows the wait. */
  busy?: boolean;
  /** Called when the field takes focus and when it loses it. */
  onFocusChange?: (focused: boolean) => void;
  /** The caller's screen focus: while true, `/` focuses this field. */
  slashShortcut?: boolean;
};

/**
 * C-SearchField: the search box of Explore and of pickers. A C-TextField with the search icon, a
 * hidden label and a clear button while it holds text. Escape clears it, then blurs it; `/` focuses
 * it while `slashShortcut` is true. What is typed is held by the caller alone: the field keeps none
 * of it and writes it nowhere.
 */
export function SearchField({
  busy = false,
  slashShortcut = false,
  value,
  onChangeText,
  onClear,
  onKeyPress,
  submitLabel = 'search',
  ...rest
}: SearchFieldProps): JSX.Element {
  const { t } = useTranslation('common');
  const input = useRef<TextInputInstance>(null);

  useShortcut(
    {
      key: '/',
      description: t('ui.shortcuts.search'),
      handler: () => {
        input.current?.focus();
      },
    },
    slashShortcut,
  );

  const clear = (): void => {
    onChangeText('');
    onClear?.();
  };

  return (
    <TextField
      {...rest}
      ref={input}
      labelHidden={true}
      value={value}
      onChangeText={onChangeText}
      leadingIcon="search"
      leadingIconBusy={busy}
      submitLabel={submitLabel}
      onClear={onClear ?? clear}
      onKeyPress={(key) => {
        onKeyPress?.(key);
        // Escape is the field's own key, not a registry shortcut: it clears, then blurs.
        if (key !== 'Escape') return;
        if (value === '') {
          input.current?.blur();
        } else {
          clear();
        }
      }}
    />
  );
}
