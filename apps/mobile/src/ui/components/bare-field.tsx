import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { TextInput } from 'react-native';
import type { TextInputInstance, TextStyle } from 'react-native';

import { opacity } from '@/ui/tokens';

export type BareFieldProps = {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  /** The accessible name. */
  label: string;
  /** Null where something above the field hears the key. */
  onEscape: (() => void) | null;
  /** Of the words, the caret and, sheerer, the placeholder. */
  color: string;
  /** The face, the size, the line and the place of the words: what they are written on decides. */
  style: TextStyle;
  testID: string;
};

// The field draws no edge of its own: what it stands in says that it is typed in.
const FIELD: TextStyle = {
  padding: 0,
  borderWidth: 0,
  margin: 0,
  backgroundColor: 'transparent',
  outlineStyle: 'solid',
  outlineWidth: 0,
  includeFontPadding: false,
  textAlignVertical: 'top',
  overflow: 'hidden',
};
// A drawing sets words without kerning and each letter at its own width, so a line breaks here where
// it breaks there. React Native's types leave these properties out; a phone does not read them.
const AS_DRAWN = {
  fontKerning: 'none',
  textRendering: 'geometricPrecision',
  resize: 'none',
} as TextStyle;

/**
 * Words typed where they stand: a field with no box, no label drawn and no text style of the app,
 * for a text on a picture. It takes the focus when it is drawn. C-TextField is the field of a form.
 */
export function BareField({
  value,
  onChange,
  placeholder,
  label,
  onEscape,
  color,
  style,
  testID,
}: BareFieldProps): JSX.Element {
  const field = useRef<TextInputInstance>(null);
  useEffect(() => {
    // After the frame that draws the field: a dialog that opens a menu gives the focus back first.
    const frame = requestAnimationFrame(() => {
      field.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <TextInput
      ref={field}
      multiline={true}
      scrollEnabled={false}
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={color}
      selectionColor={color}
      aria-label={label}
      autoCorrect={true}
      spellCheck={false}
      // What is typed is the drawing itself, at the size it is drawn: the system's text size may
      // not carry the field away from it.
      maxFontSizeMultiplier={1}
      disableFullscreenUI={true}
      onKeyPress={(event) => {
        if (onEscape === null || event.nativeEvent.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onEscape();
      }}
      style={[
        FIELD,
        AS_DRAWN,
        style,
        { color },
        value === '' ? { opacity: opacity.studioPlaceholder } : null,
      ]}
      testID={testID}
    />
  );
}
