import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { TextInput } from 'react-native';
import type { TextInputInstance, TextStyle } from 'react-native';

import { opacity } from '@/ui/tokens';

import { focusAt } from './focus-at';

export type BareFieldProps = {
  value: string;
  onChange: (text: string) => void;
  /** Where the caret stands at first, as an index of the words; without it, at their end. */
  caret?: number;
  placeholder: string;
  /** The accessible name. */
  label: string;
  /** Null where something above the field hears the key. */
  onEscape: (() => void) | null;
  /** True while a question stands over it: it takes the focus again once that is gone. */
  waits?: boolean;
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
  caret,
  placeholder,
  label,
  onEscape,
  waits = false,
  color,
  style,
  testID,
}: BareFieldProps): JSX.Element {
  const field = useRef<TextInputInstance>(null);
  const [first] = useState(caret ?? value.length);
  const begun = useRef(false);
  useEffect(() => {
    if (waits) return undefined;
    // After the frame that draws the field: a dialog that opens a menu gives the focus back first.
    const frame = requestAnimationFrame(() => {
      // Once typing has begun the caret is the person's: it is where they left it.
      if (begun.current) field.current?.focus();
      else focusAt(field.current, first);
      begun.current = true;
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [first, waits]);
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
        // The caret alone, with no words to stand back, is as clear as the letters will be.
        value === '' && placeholder !== '' ? { opacity: opacity.studioPlaceholder } : null,
      ]}
      testID={testID}
    />
  );
}
