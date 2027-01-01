import { ZIP_TEXT_MAX, typeRoles } from '@citizenrun/shared';
import { useId, useRef, useState } from 'react';
import type { JSX } from 'react';
import { TextInput, View } from 'react-native';
import type { TextInputInstance, TextStyle, ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { fieldFocusStyle } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, textScale, wordsFrom } from '@/ui/tokens';

import { Button } from './button';
import { useFieldTextStyle } from './field-frame';
import { describedByProps } from './field-shell';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { useInteractionPreview } from './pressable';
import { Text } from './text';

export type ZipFieldProps = {
  /** The field's name, and what it reads while it is empty. */
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  submitLabel: string;
  /** Called by the button and by Enter. The field keeps the focus Enter was pressed with. */
  onSubmit: () => void;
  /** An answer is on its way: the button waits and the ZIP code stays. */
  busy?: boolean;
  /** Why the last press led nowhere, under the field. */
  error?: string | null;
  /**
   * Default 'alone': the page's one field, with its pin. 'beside': in one line with a button that asks the
   * device. It is as high as every other field and has no pin, because that button has the sign of a
   * place; on a phone an arrow stands for the words of its own button.
   */
  form?: 'alone' | 'beside';
  /** Default 'page'. 'hero': the field stands on a gradient, where its error is drawn in the hero's color. */
  ground?: 'page' | 'hero';
  /** The field takes the focus as it is drawn. */
  autoFocus?: boolean;
  onFocusChange?: (focused: boolean) => void;
  testID: string;
};

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const FIELD: ViewStyle = {
  ...ROW,
  minHeight: size.landing.fieldHeight,
  borderRadius: radius.row,
};
const LOW: ViewStyle = { minHeight: size.input, borderRadius: radius.control };
const COLUMN: ViewStyle = { gap: space.x3 };
const ERROR: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x1 };
const ERROR_ICON: ViewStyle = { justifyContent: 'center' };
const ERROR_WORDS: ViewStyle = { flex: 1 };
// The whole height of the field takes a press, not the line of text alone.
const INPUT: TextStyle = { alignSelf: 'stretch' };

/**
 * C-ZipField: a visitor's ZIP code with the button that uses it inside the field's right end. With
 * larger text on a phone the button of a field that stands alone goes under it, at its full width.
 * The field never keeps, logs or sends what is typed: that is the caller's alone.
 */
export function ZipField({
  label,
  value,
  onChangeText,
  submitLabel,
  onSubmit,
  busy = false,
  error = null,
  form = 'alone',
  ground = 'page',
  autoFocus = false,
  onFocusChange,
  testID,
}: ZipFieldProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const preview = useInteractionPreview();
  const text = useFieldTextStyle(false);
  const errorId = useId();
  const input = useRef<TextInputInstance>(null);
  const [isFocused, setFocused] = useState(false);
  const focused = isFocused || preview.focused === true;
  const onHero = ground === 'hero';
  const scale = Math.max(layout.fontScale, theme.textScale);
  const compact = layout.breakpoint === 'compact';
  const beside = form === 'beside';
  // A browser that enlarges its page says so by its window alone.
  const larger = scale >= textScale.tightFrom || layout.width < wordsFrom.zipButton;
  const stacked = !beside && compact && larger;
  const corner = beside ? radius.control : radius.row;
  const submit = (): void => {
    onSubmit();
    // A press that finds nothing to use leaves the person in the field, ready to type.
    input.current?.focus();
  };
  // The web takes the focus out of the field a tick after Enter; it comes back in the tick after that.
  const submitFromField = (): void => {
    submit();
    setTimeout(() => {
      setTimeout(() => input.current?.focus(), 0);
    }, 0);
  };
  // The button stands the same room inside the field's end as above and under it. An error's line
  // takes its width out of that room, so nothing in the field moves.
  const edge = error === null ? 0 : rule.fieldState;
  const end = beside ? (size.input - size.button) / 2 : stacked ? space.x4 : space.x2;
  const line = focused ? fieldFocusStyle(theme, corner, error !== null) : null;
  const button =
    beside && compact ? (
      <IconButton
        icon="arrow"
        variant="primary"
        label={submitLabel}
        busy={busy}
        onPress={submit}
        testID={`${testID}-submit`}
      />
    ) : (
      <Button
        variant="primary"
        size={stacked ? 'lg' : 'md'}
        label={submitLabel}
        busy={busy}
        fullWidth={stacked}
        onPress={submit}
        testID={`${testID}-submit`}
      />
    );
  return (
    <View style={COLUMN}>
      <View
        style={[
          FIELD,
          beside ? LOW : null,
          elevationStyle(theme.name, onHero ? 'featured' : 'raised'),
          {
            backgroundColor: theme.color.surface,
            paddingLeft: space.x4 - edge,
            paddingRight: end - edge,
            borderWidth: edge,
            borderColor: theme.color.danger,
          },
          line,
        ]}
      >
        {beside ? null : <Icon name="pin" size="medium" tone="secondary" />}
        <TextInput
          ref={input}
          autoFocus={autoFocus}
          style={[text, INPUT]}
          value={value}
          onChangeText={onChangeText}
          placeholder={label}
          placeholderTextColor={theme.color.textSecondary}
          aria-label={label}
          aria-invalid={error === null ? undefined : true}
          {...describedByProps(error === null ? undefined : errorId)}
          inputMode="numeric"
          autoComplete="postal-code"
          textContentType="postalCode"
          autoCorrect={false}
          maxLength={ZIP_TEXT_MAX}
          enterKeyHint="go"
          submitBehavior="submit"
          onSubmitEditing={busy ? undefined : submitFromField}
          onFocus={() => {
            setFocused(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            setFocused(false);
            onFocusChange?.(false);
          }}
          testID={testID}
        />
        {stacked ? null : <View>{button}</View>}
      </View>
      {error === null ? null : (
        <View nativeID={errorId} style={ERROR} role="alert" accessibilityLiveRegion="assertive">
          <View style={[ERROR_ICON, { minHeight: typeRoles.label.lineHeight * scale }]}>
            <Icon name="warning" size="small" tone={onHero ? 'onHero' : 'danger'} />
          </View>
          <View style={ERROR_WORDS}>
            <Text role="label" tone={onHero ? 'onHero' : 'danger'}>
              {error}
            </Text>
          </View>
        </View>
      )}
      {stacked ? button : null}
    </View>
  );
}
