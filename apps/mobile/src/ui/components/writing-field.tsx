import { typeRoles } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { Text as NativeText, TextInput, View } from 'react-native';
import type { TextInputInstance, TextStyle, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';

import { useFieldTextStyle } from './field-frame';
import { focusAt } from './focus-at';

export type WritingFieldProps = {
  value: string;
  onChange: (text: string) => void;
  /** The accessible name, which nothing draws. */
  label: string;
  placeholder: string;
  maxLength: number;
  /** The least lines it is tall. It is as tall as its words from there on, and its page scrolls. */
  lines: number;
  /** `off` where the field stands on a ground of its own: a browser draws what it fills in its own colors. */
  autoComplete?: 'off';
  testID: string;
};

/** Ends the copy of the words, so a last line that is still empty has its height. */
const ZERO_WIDTH_SPACE = '\u200B';

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'stretch' };
// The copy is as wide as the row and takes none of its width, so the input lies over it.
const COPY: TextStyle = { width: '100%', marginRight: '-100%', flexShrink: 0, opacity: 0 };
const FIELD: TextStyle = {
  borderWidth: 0,
  margin: 0,
  backgroundColor: 'transparent',
  textAlignVertical: 'top',
  overflow: 'hidden',
};
// The browser's own handle for a field's size; React Native's types leave the property out.
const NO_HANDLE = { resize: 'none' } as TextStyle;

/**
 * Words written on the page itself: a field with no box and no label drawn, which is ready for
 * typing when it appears, behind the words that are there. C-TextField is the field of a form.
 */
export function WritingField({
  value,
  onChange,
  label,
  placeholder,
  maxLength,
  lines,
  autoComplete,
  testID,
}: WritingFieldProps): JSX.Element {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const field = useRef<TextInputInstance>(null);
  const end = useRef(value.length);
  useEffect(() => {
    end.current = value.length;
  }, [value]);
  useEffect(() => {
    // After the frame that draws the field: a dialog places its own focus first.
    const frame = requestAnimationFrame(() => {
      focusAt(field.current, end.current);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const text = useFieldTextStyle(false);
  const line = typeRoles.body.lineHeight * theme.textScale * fontScale;
  return (
    <View style={[ROW, { minHeight: lines * line }]}>
      <NativeText
        style={[text, COPY]}
        selectable={false}
        pointerEvents="none"
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {value}
        {ZERO_WIDTH_SPACE}
      </NativeText>
      <TextInput
        ref={field}
        multiline={true}
        scrollEnabled={false}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={theme.color.textSecondary}
        selectionColor={theme.color.text}
        maxLength={maxLength}
        aria-label={label}
        autoCapitalize="sentences"
        {...(autoComplete === undefined ? {} : { autoComplete })}
        style={[text, FIELD, NO_HANDLE]}
        testID={testID}
      />
    </View>
  );
}
