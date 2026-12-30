import { typeRoles } from '@citizenrun/shared';
import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { Pressable as NativePressable, Text as NativeText, TextInput, View } from 'react-native';
import type { TextInputInstance, TextStyle, ViewStyle } from 'react-native';

import { fieldFocusStyle } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { useFieldTextStyle } from './field-frame';
import { describedByProps } from './field-shell';
import { focusAt, isPageField } from './focus-at';
import { useInteractionPreview } from './pressable';

/** Where the caret stands, or what is selected: indexes of the text. */
export type FieldSelection = { start: number; end: number };

/** A key press as the field hears it; a phone's says the key and nothing more. */
export type FieldKey = {
  key: string;
  shiftKey?: unknown;
  isComposing?: unknown;
  keyCode?: unknown;
};

export type GrowingFieldHandle = {
  /** Gives the field the focus with the caret where the person left it. */
  focus: () => void;
  /** Takes the focus from the field, and a phone's keyboard with it. */
  blur: () => void;
  isFocused: () => boolean;
  /** Where the caret stands, also while the field has no focus. */
  selection: () => FieldSelection;
  /** Puts the caret there once the text that is handed over next has been drawn. */
  placeCaret: (at: number) => void;
};

export type GrowingFieldProps = {
  value: string;
  onChangeText: (value: string) => void;
  /** What the field asks for: its placeholder and its accessible name. */
  placeholder: string;
  /** The most lines it is tall; the rest scrolls inside it. */
  lines: number;
  /**
   * A control at the end of the field, inside its frame and level with the last line. Null while it
   * is away: a text that is written keeps the room of it, so no line breaks anew as it comes and
   * goes, and nothing written is ever under it.
   */
  trailing?: ReactNode;
  /** Called with each key; true says the key was taken, and it makes no text. */
  onKey?: (key: FieldKey) => boolean;
  onFocusChange?: (focused: boolean) => void;
  /** The id of the line that describes the field. */
  describedBy?: string | undefined;
  ref?: Ref<GrowingFieldHandle>;
  testID: string;
};

/** Ends the copy of the text, so a last line that is still empty has its height. */
const ZERO_WIDTH_SPACE = '\u200B';

const FRAME: ViewStyle = {
  flex: 1,
  minWidth: 0,
  minHeight: size.input,
  flexDirection: 'row',
  alignItems: 'center',
  paddingLeft: space.x4,
  borderWidth: rule.control,
  borderRadius: radius.card,
};
// The frame is no button: it only hands a press on to its input.
const PLAIN_CURSOR: ViewStyle = { cursor: 'auto' };
const LINES: ViewStyle = { flex: 1, minWidth: 0, overflow: 'hidden', marginVertical: space.x3 };
// The copy gives the field its height; nobody sees it.
const COPY: TextStyle = { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', opacity: 0 };
// The input lies over the copy and fills it, whatever height it would take by itself.
const INPUT: TextStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  textAlignVertical: 'top',
};
const NO_END: ViewStyle = { width: space.x4 };
// As tall as a field of one line inside its edge, so the control stays level with the last line.
const END: ViewStyle = {
  alignSelf: 'flex-end',
  height: size.input - 2 * rule.control,
  width: size.buttonSmall + 2 * space.x2,
  alignItems: 'center',
  justifyContent: 'center',
};

/**
 * C-GrowingField: the field a message is written in. One line high at first, it grows with its text
 * to `lines` and scrolls the rest inside. It keeps where the caret stands, so what is put in from
 * beside it goes to the right place also while the field has no focus. What is typed is the
 * caller's alone: the field keeps none of it and writes it nowhere.
 */
export function GrowingField({
  value,
  onChangeText,
  placeholder,
  lines,
  trailing,
  onKey,
  onFocusChange,
  describedBy,
  ref,
  testID,
}: GrowingFieldProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const preview = useInteractionPreview();
  const text = useFieldTextStyle(false);
  const input = useRef<TextInputInstance>(null);
  const [isFocused, setFocused] = useState(false);
  const caret = useRef<FieldSelection>({ start: value.length, end: value.length });
  const length = useRef(value.length);
  // A caret that waits for the text it belongs to.
  const placing = useRef<number | null>(null);

  // A browser's field is asked itself while it has the focus: it knows a selection the moment it is
  // made. A phone's says so by its event.
  const remember = useCallback((): void => {
    const host: unknown = input.current;
    if (isPageField(host)) caret.current = { start: host.selectionStart, end: host.selectionEnd };
  }, []);

  useImperativeHandle(
    ref,
    (): GrowingFieldHandle => ({
      focus: () => {
        // It has the focus, and the caret where the person put it.
        if (input.current?.isFocused() ?? false) return;
        // A text that has been emptied since has no such place any more.
        focusAt(input.current, Math.min(caret.current.end, length.current));
      },
      blur: () => {
        input.current?.blur();
      },
      isFocused: () => input.current?.isFocused() ?? false,
      selection: () => {
        if (input.current?.isFocused() ?? false) remember();
        return caret.current;
      },
      placeCaret: (at) => {
        caret.current = { start: at, end: at };
        placing.current = at;
      },
    }),
    [remember],
  );

  useLayoutEffect(() => {
    length.current = value.length;
    const at = placing.current;
    placing.current = null;
    if (at === null || !(input.current?.isFocused() ?? false)) return;
    focusAt(input.current, at);
  }, [value]);

  const focused = isFocused || preview.focused === true;
  // One line of the text at the text size in use.
  const line = typeRoles.body.lineHeight * theme.textScale * layout.fontScale;
  const focus = (): void => {
    input.current?.focus();
  };

  return (
    <NativePressable
      accessible={false}
      focusable={false}
      tabIndex={-1}
      style={[
        FRAME,
        PLAIN_CURSOR,
        { backgroundColor: theme.color.surface, borderColor: theme.color.rule },
        focused ? fieldFocusStyle(theme, radius.card) : null,
      ]}
      onPress={focus}
      // Focus given to the frame by code goes on to the input: the frame is never a stop.
      onFocus={focus}
    >
      {/* The field is as tall as its text, from one line to the most: an unseen copy of the text in
          the same style gives the height, and the input fills it and scrolls the rest. */}
      <View style={[LINES, { minHeight: line, maxHeight: lines * line }]}>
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
          ref={input}
          multiline={true}
          autoCapitalize="sentences"
          accessibilityLabel={placeholder}
          {...describedByProps(describedBy)}
          style={[text, INPUT]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.color.textSecondary}
          onSelectionChange={(event) => {
            caret.current = event.nativeEvent.selection;
          }}
          onFocus={() => {
            setFocused(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            remember();
            setFocused(false);
            onFocusChange?.(false);
          }}
          onKeyPress={(event) => {
            if (onKey?.(event.nativeEvent) === true) event.preventDefault();
          }}
          testID={testID}
        />
      </View>
      {trailing === undefined || (trailing === null && value === '') ? (
        <View style={NO_END} />
      ) : (
        <View style={END}>{trailing}</View>
      )}
    </NativePressable>
  );
}
