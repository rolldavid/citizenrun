import { useEffect, useId, useRef, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable as NativePressable, Text as NativeText, TextInput, View } from 'react-native';
import type { TextInputInstance, TextStyle, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { typeRoles } from '@citizenrun/shared';

import { fieldFocusStyle } from '@/ui/focus';
import { playHaptic } from '@/ui/haptic';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { useFieldTextStyle } from './field-frame';
import { describedByProps } from './field-shell';
import { IconButton } from './icon-button';
import { useInteractionPreview } from './pressable';
import { Text } from './text';

export type ComposerProps = {
  value: string;
  onChangeText: (value: string) => void;
  onSend: () => void;
  /** What the field asks for: its placeholder and its accessible name. */
  placeholder: string;
  canSend: boolean;
  /** A send is on its way: nothing more is sent until it ends. */
  busy?: boolean;
  maxLength: number;
  /** Given, a photo button stands at the start of the row and calls it. */
  onPickImage?: () => void;
  /** What is sent with the text, drawn in a row over the field: a C-Composer attachment element. */
  attachment?: ReactElement | null;
  /** A line over the field that says what is being answered, with a way out of it. */
  replyingTo?: { text: string; onCancel: () => void } | null;
  /** Replaces the whole bar with one sentence: nothing can be written here. */
  closedText?: string | null;
  /** The ids of the named parts, where a caller's differ from the derived `<testID>-<part>` ids. */
  partTestIDs?: { field?: string; send?: string; image?: string; closed?: string };
  /** Given, the field takes the focus when this answers true. It is asked as the field is drawn. */
  takeFocus?: (() => boolean) | null;
  /** Called when the field takes the focus and when it loses it, and not when it goes with it. */
  onFocusChange?: ((focused: boolean) => void) | undefined;
  /** The ground it stands on: the page, or the surface of a dialog. Default 'page'. */
  ground?: 'page' | 'surface';
  testID: string;
};

/** The count shows once this few characters are left. */
export const COMPOSER_COUNT_FROM_END = 20; // C-Composer
/** The most lines the field grows to before its text scrolls inside it. */
const LINES_MOST = 5;

/** Ends the copy of the text, so a last line that is still empty has its height. */
const ZERO_WIDTH_SPACE = '​';

const REPLYING: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginBottom: space.x1,
};
const REPLYING_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
// What is sent with the text stands over the field.
const ATTACHMENT: ViewStyle = { marginBottom: space.x2 };
// The send button stays at the foot of the row as the field grows.
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'flex-end', gap: space.x2 };
const FRAME: ViewStyle = {
  flex: 1,
  minWidth: 0,
  minHeight: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x4,
  paddingVertical: space.x2,
  borderWidth: rule.control,
  borderRadius: radius.control,
};
// The frame is no button: it only hands a press on to its input.
const PLAIN_CURSOR: ViewStyle = { cursor: 'auto' };
const LINES: ViewStyle = { overflow: 'hidden' };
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
const COUNT: ViewStyle = { marginTop: space.x1 };

/**
 * What a key press says of itself. A browser's key event says which modifier keys were down and
 * whether an input method is at work; a phone's says the key and nothing more.
 */
type KeyNews = { key: string; shiftKey?: unknown; isComposing?: unknown };

/**
 * C-Composer: the bar a comment or a message is written in, at the foot of a post or a thread. A
 * photo button where the caller takes photos, and what is sent with the text in a row over the
 * field. A field that starts one line high and grows to five, then scrolls inside; a send button,
 * off until there is something to send. Enter sends where the key press says which modifier keys were down, which only a keyboard's
 * does, and Shift with Enter makes a line; a phone's return key says nothing of the kind and makes
 * a line, so there the button sends. What is typed is the caller's alone: the bar keeps none of it
 * and writes it nowhere.
 */
export function Composer({
  value,
  onChangeText,
  onSend,
  placeholder,
  canSend,
  busy = false,
  maxLength,
  onPickImage,
  attachment = null,
  replyingTo = null,
  closedText = null,
  partTestIDs,
  takeFocus = null,
  onFocusChange,
  ground = 'page',
  testID,
}: ComposerProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const preview = useInteractionPreview();
  const input = useRef<TextInputInstance>(null);
  const countId = useId();
  const [isFocused, setFocused] = useState(false);
  const text = useFieldTextStyle(false);

  useEffect(() => {
    if (takeFocus?.() === true) input.current?.focus();
  }, [takeFocus]);

  const bar: ViewStyle = {
    backgroundColor: ground === 'page' ? theme.color.bg : theme.color.surface,
    borderTopWidth: rule.hairline,
    borderTopColor: theme.color.ruleSoft,
    paddingTop: space.x2,
    paddingBottom: space.x2 + insets.bottom,
    paddingHorizontal: layout.gutter,
  };

  if (closedText !== null) {
    return (
      <View style={bar}>
        <Text role="caption" tone="secondary" testID={partTestIDs?.closed ?? `${testID}-closed`}>
          {closedText}
        </Text>
      </View>
    );
  }

  const focused = isFocused || preview.focused === true;
  // One line of the text at the text size in use.
  const line = typeRoles.body.lineHeight * theme.textScale * layout.fontScale;
  const counts = value.length >= maxLength - COMPOSER_COUNT_FROM_END;
  const atLimit = value.length >= maxLength;

  const send = (): void => {
    if (!canSend || busy) return;
    playHaptic('light');
    onSend();
  };
  const focus = (): void => {
    input.current?.focus();
  };

  return (
    <View style={bar}>
      {replyingTo === null ? null : (
        <View style={REPLYING}>
          <View style={REPLYING_WORDS}>
            <Text role="caption" tone="secondary">
              {replyingTo.text}
            </Text>
          </View>
          <Button
            variant="quiet"
            size="sm"
            label={t('cancel')}
            testID={`${testID}-cancel`}
            onPress={replyingTo.onCancel}
          />
        </View>
      )}
      {attachment === null ? null : <View style={ATTACHMENT}>{attachment}</View>}
      <View style={ROW}>
        {onPickImage === undefined ? null : (
          <IconButton
            icon="image"
            variant="plain"
            label={t('ui.composer.image')}
            testID={partTestIDs?.image ?? `${testID}-image`}
            onPress={onPickImage}
          />
        )}
        <NativePressable
          accessible={false}
          focusable={false}
          tabIndex={-1}
          style={[
            FRAME,
            PLAIN_CURSOR,
            { backgroundColor: theme.color.surface, borderColor: theme.color.rule },
            focused ? fieldFocusStyle(theme, radius.control) : null,
          ]}
          onPress={focus}
          // Focus given to the frame by code goes on to the input: the frame is never a stop.
          onFocus={focus}
        >
          {/* The field is as tall as its text, from one line to the most: an unseen copy of the
              text in the same style gives the height, and the input fills it and scrolls the rest. */}
          <View style={[LINES, { minHeight: line, maxHeight: LINES_MOST * line }]}>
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
              {...describedByProps(counts ? countId : undefined)}
              style={[text, INPUT]}
              value={value}
              onChangeText={onChangeText}
              placeholder={placeholder}
              placeholderTextColor={theme.color.textSecondary}
              maxLength={maxLength}
              onFocus={() => {
                setFocused(true);
                onFocusChange?.(true);
              }}
              onBlur={() => {
                setFocused(false);
                onFocusChange?.(false);
              }}
              onKeyPress={(event) => {
                const news: KeyNews = event.nativeEvent;
                if (news.key !== 'Enter') return;
                // A phone's return key says nothing of the modifier keys: it makes a line.
                if (typeof news.shiftKey !== 'boolean' || news.shiftKey) return;
                // Enter that takes a word from an input method is not the end of the comment.
                if (news.isComposing === true) return;
                event.preventDefault();
                send();
              }}
              testID={partTestIDs?.field ?? `${testID}-field`}
            />
          </View>
        </NativePressable>
        <IconButton
          icon="send"
          variant="primary"
          label={t('ui.composer.send')}
          disabled={!canSend || busy}
          testID={partTestIDs?.send ?? `${testID}-send`}
          onPress={send}
        />
      </View>
      {counts ? (
        // At the limit the count is a new element that is said once, at the next pause.
        <View
          key={atLimit ? 'limit' : 'count'}
          nativeID={countId}
          style={COUNT}
          accessibilityLiveRegion={atLimit ? 'polite' : undefined}
          aria-live={atLimit ? 'polite' : undefined}
        >
          <Text role="caption" tone="secondary" tabular={true}>
            {t('ui.field.count', { count: value.length, max: maxLength })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
