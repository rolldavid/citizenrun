import { linkify } from '@citizenrun/shared';
import { useRecyclingState } from '@shopify/flash-list';
import { Suspense, useEffect, useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable as NativePressable, View } from 'react-native';
import type {
  AccessibilityActionEvent,
  DimensionValue,
  LayoutChangeEvent,
  ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';

import { averageColor } from '@/ui/blurhash-color';
import { elevationStyle } from '@/ui/elevation';
import { motion, useOncePerItem, useReducedMotion, useRise } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { mediaShape } from '@/ui/media-shape';
import { gesture, radius, rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { Link } from './link';
import { MediaImage } from './media-tap-layer';
import { Pressable, useInteractionPreview } from './pressable';
import { SharedItemLongPressContext } from './shared-item-card';
import { Skeleton } from './skeleton';
import { Text } from './text';

export type MessageBubbleProps = {
  side: 'theirs' | 'yours';
  state: 'sent' | 'pending' | 'failed' | 'processing' | 'blocked' | 'removed' | 'collapsed';
  text: string | null;
  photo: {
    key: string;
    url: string;
    width: number | null;
    height: number | null;
    blurhash: string | null;
    alt: string;
    /** It is kept in memory alone, and nothing of it on the device. */
    isPrivate?: boolean;
    /** Its address opens nothing any more. */
    onBroken?: () => void;
  } | null;
  /** A C-SharedItemCard. */
  shared: ReactElement | null;
  /** A file or a video, drawn by the caller: a card of its own width, or a picture of a shape. */
  attachment?: ReactElement | null;
  attachmentShape?: ReturnType<typeof mediaShape> | null;
  /**
   * Who wrote it, over the first of several messages by one person in a room of many; with an
   * address the name leads there.
   */
  author?: { name: string; href: string | null } | null;
  /** The message this one answers, in short. `onPress` shows it; null where it cannot be seen. */
  quote?: { author: string | null; text: string; onPress: (() => void) | null } | null;
  /**
   * What can be pressed inside of the bubble, by name: a phone's screen reader takes the bubble as one
   * element, and offers these as its actions.
   */
  inside?: readonly { name: string; label: string; run: () => void }[];
  /** False inside a request: nothing in the text can be pressed. */
  linksClickable: boolean;
  /**
   * The sentence of a failed, a blocked, a removed and a collapsed message; under one on its way what
   * stands in place of "Sending".
   */
  statusText: string | null;
  onRetry?: () => void;
  /** What the button says, where "Retry" would be wrong: the message was sent. */
  retryLabel?: string;
  onDiscard?: () => void;
  /** What the button says, where "Discard" would be wrong: something is on its way, and is stopped. */
  discardLabel?: string;
  onReveal?: () => void;
  onBlock?: () => void;
  onReport?: () => void;
  /** A long press, or the more button under a pointer or the keyboard. */
  onOpenMenu?: () => void;
  /** Which arrival to play, once: a message that came while the thread was open. */
  enter?: 'sent' | 'incoming' | null;
  /** The bubble's whole accessible name, one sentence: who, the text, the time, the state. */
  accessibilityLabel: string;
  /** The message's id: the arrival plays once for it, however often its cell is drawn. */
  enterKey: string;
  testID: string;
};

export type ThreadStampProps = { text: string; align: 'center' | 'end'; testID?: string };

/** The parts of a whole a percentage counts. */
const PER_CENT = 100;

/** A share of the thread's width, as a layout takes it. */
function shareOf(share: number): DimensionValue {
  const hundredths = Math.round(share * PER_CENT);
  return `${String(hundredths)}%`;
}

const BUBBLE_SHARE = shareOf(size.bubbleMaxShare);
const CARD_SHARE = shareOf(size.shareCardMaxShare);
const WHOLE: DimensionValue = '100%';

const ROW: ViewStyle = { paddingBottom: space.x2 };
const COLUMN: ViewStyle = { alignSelf: 'stretch', gap: space.x1 };
// One part of a message, across the thread: it starts at the sender's side.
const LINE: ViewStyle = {
  alignSelf: 'stretch',
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
};
const LINE_YOURS: ViewStyle = { ...LINE, flexDirection: 'row-reverse' };
const TEXT_BLOCK: ViewStyle = { flexShrink: 1, maxWidth: BUBBLE_SHARE };
const PHOTO_BLOCK: ViewStyle = { width: BUBBLE_SHARE };
const CARD_BLOCK: ViewStyle = { width: WHOLE, maxWidth: CARD_SHARE };
const BUBBLE: ViewStyle = {
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  borderRadius: radius.row,
};
const BLOCKED: ViewStyle = { ...BUBBLE, borderRadius: radius.control };
const OUTLINED: ViewStyle = { ...BUBBLE, borderWidth: rule.hairline };
// A photo keeps its square corners: nothing masks it and nothing is drawn over it.
const PHOTO: ViewStyle = {
  width: WHOLE,
  borderRadius: radius.none,
  borderWidth: rule.hairline,
  overflow: 'hidden',
};
// Typed by what it holds: the box is the style of an image.
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
// What is answered stands behind a line at its start, over the words of the answer.
const QUOTE: ViewStyle = {
  paddingLeft: space.x2,
  borderLeftWidth: rule.control,
  marginBottom: space.x1,
};
const SQUARE = 1;
const QUOTED_LINES = 2;
const AUTHOR: ViewStyle = { paddingHorizontal: space.x3, paddingTop: space.x1 };
const STATUS: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const STATUS_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const BUTTONS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const BUTTONS_IN_BUBBLE: ViewStyle = { ...BUTTONS, marginTop: space.x2 };
// The surface a long press is taken on is no button: a press on it does nothing.
const PLAIN_CURSOR: ViewStyle = { cursor: 'auto' };
const SHOWN: ViewStyle = { opacity: 1 };
const UNSHOWN: ViewStyle = { opacity: 0 };
const STAMP: ViewStyle = { paddingVertical: space.x2 };

/** What a phone's screen reader passes by; the web keeps the element, which has no other way in. */
const UNSEEN_ON_PHONES = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

type Action = { name: string; label: string; run: () => void };

/**
 * C-MessageBubble: one message of a thread. A photo, a shared item's card and the text stand one
 * under the other at the sender's side: theirs at the start, a raised surface bubble; yours at the
 * end, on the brand color. A photo is a block of its own with square corners, in its own shape from
 * the start, and is never inside a bubble, masked or covered. A message on its way says so under it; one that
 * failed says why, with the buttons that send it again or drop it; a photo being made ready is a
 * skeleton of its shape; a message that could not be sent, one that was removed and one that is
 * hidden are each a sentence. Links in the text can be pressed only where the caller says so. A
 * message that arrives while the thread is open rises into place once (MO-messages); nothing else
 * moves. The bubble is one element to a screen reader, named by the caller's sentence, and every
 * button it draws is one of its actions too.
 */
export function MessageBubble({
  side,
  state,
  text,
  photo,
  shared,
  attachment = null,
  attachmentShape = null,
  author = null,
  quote = null,
  inside = [],
  linksClickable,
  statusText,
  onRetry,
  retryLabel,
  onDiscard,
  discardLabel,
  onReveal,
  onBlock,
  onReport,
  onOpenMenu,
  enter = null,
  accessibilityLabel,
  enterKey,
  testID,
}: MessageBubbleProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const reduced = useReducedMotion();
  const preview = useInteractionPreview();
  const [hovered, setHovered] = useState(false);
  const [moreFocused, setMoreFocused] = useState(false);
  const [skeletonSide, setSkeletonSide] = useState<number | null>(null);

  // MO-messages. Whether this message rises is settled when it is first drawn in a cell; the set
  // of messages that have risen lives outside the cell, so one scrolled away and back stays still.
  const { shouldPlay, markPlayed } = useOncePerItem('enter', enter === null ? undefined : enterKey);
  const [rises] = useRecyclingState(enter !== null && shouldPlay, [enterKey]);
  const [risen, setRisen] = useRecyclingState(false, [enterKey]);
  const sent = enter === 'sent';
  const rise = useRise(
    risen,
    sent ? motion.distance.riseSent : motion.distance.riseIncoming,
    sent ? motion.duration.rise : motion.duration.fade,
  );
  useEffect(() => {
    if (rises) markPlayed();
  }, [rises, markPlayed]);
  useEffect(() => {
    if (!rises) return undefined;
    // The bubble is drawn at its start first, so the rise has somewhere to come from.
    const frame = requestAnimationFrame(() => {
      setRisen(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [rises, enterKey, setRisen]);

  const yours = side === 'yours';
  const whole = state === 'sent' || state === 'pending' || state === 'failed';
  const raised = elevationStyle(theme.name, 'raised');
  const theirsGround: ViewStyle = { backgroundColor: theme.color.surface, ...raised };
  const line = yours ? LINE_YOURS : LINE;

  /** A part of the message that takes the long press, where there is a menu to open. */
  const held = (part: ReactNode, style: ViewStyle, name: string): ReactNode =>
    onOpenMenu === undefined ? (
      <View style={style}>{part}</View>
    ) : (
      <NativePressable
        accessible={false}
        focusable={false}
        tabIndex={-1}
        style={[style, PLAIN_CURSOR]}
        // The caller's function takes nothing: the press event stays here.
        onLongPress={() => {
          onOpenMenu();
        }}
        delayLongPress={gesture.longPressMs}
        testID={`${testID}-${name}`}
      >
        {part}
      </NativePressable>
    );

  const quotedLines =
    quote === null ? null : (
      <View style={[QUOTE, { borderLeftColor: yours ? theme.color.onBrand : theme.color.brand }]}>
        {quote.author === null ? null : (
          <Text role="meta" tone={yours ? 'onBrand' : 'primary'} numberOfLines={1}>
            {/* The space keeps the name and the text apart where they are read as one line. */}
            {`${quote.author} `}
          </Text>
        )}
        <Text role="caption" tone={yours ? 'onBrand' : 'secondary'} numberOfLines={QUOTED_LINES}>
          {quote.text}
        </Text>
      </View>
    );
  const quoted =
    quote === null ? null : quote.onPress === null ? (
      <View testID={`${testID}-quote`}>{quotedLines}</View>
    ) : (
      <Pressable
        role="button"
        label={quote.author === null ? quote.text : `${quote.author}. ${quote.text}`}
        onPress={quote.onPress}
        feedback="none"
        within={true}
        testID={`${testID}-quote`}
      >
        {quotedLines}
      </Pressable>
    );
  const words =
    text === null && quoted === null ? null : (
      <View style={[BUBBLE, yours ? { backgroundColor: theme.color.brand } : theirsGround]}>
        {quoted}
        {text === null ? null : (
          <Text role="body" tone={yours ? 'onBrand' : 'primary'} testID={`${testID}-text`}>
            {linksClickable
              ? linkify(text).map((segment, at) =>
                  segment.type === 'link' ? (
                    <Link
                      // The segments of one text never change places.
                      key={at}
                      href={segment.href}
                      external={true}
                      userContent={true}
                      variant="inline"
                      tone={yours ? 'inverse' : 'default'}
                      label={segment.value}
                      testID={`${testID}-link`}
                    >
                      {segment.value}
                    </Link>
                  ) : (
                    segment.value
                  ),
                )
              : text}
          </Text>
        )}
      </View>
    );

  const parts: { key: string; part: ReactNode }[] = [];
  if (author !== null) {
    parts.push({
      key: 'author',
      part: (
        <View style={[AUTHOR, TEXT_BLOCK]}>
          {author.href === null ? (
            <Text role="meta" tone="secondary" numberOfLines={1}>
              {author.name}
            </Text>
          ) : (
            <Link
              href={author.href}
              variant="bare"
              label={author.name}
              drawn={{ width: size.target, height: space.x4 }}
              room={{ bottom: 0 }}
              testID={`${testID}-author`}
            >
              <Text role="meta" tone="brand" numberOfLines={1}>
                {author.name}
              </Text>
            </Link>
          )}
        </View>
      ),
    });
  }
  if (whole && photo !== null) {
    const { aspectRatio, maxWidth } = mediaShape(photo.width, photo.height);
    const { onBroken } = photo;
    parts.push({
      key: 'photo',
      part: held(
        <View
          style={[
            PHOTO,
            {
              aspectRatio,
              borderColor: theme.color.ruleSoft,
              backgroundColor: averageColor(photo.blurhash) ?? theme.color.well,
            },
          ]}
          testID={`${testID}-photo`}
        >
          <Suspense fallback={null}>
            <MediaImage
              source={{ uri: photo.url }}
              recyclingKey={photo.key}
              contentFit="cover"
              // MO-loading: the photo fades in over its flat color, and under reduced motion too.
              transition={reduced ? motion.duration.fade : motion.duration.photoFade}
              alt={photo.alt}
              accessibilityLabel={photo.alt}
              style={FILL}
              {...(photo.isPrivate === true ? { cachePolicy: 'memory' as const } : {})}
              {...(onBroken === undefined
                ? {}
                : {
                    onError: () => {
                      onBroken();
                    },
                  })}
            />
          </Suspense>
        </View>,
        { ...PHOTO_BLOCK, maxWidth },
        'photo-hold',
      ),
    });
  }
  if (whole && attachment !== null) {
    const room =
      attachmentShape === null
        ? CARD_BLOCK
        : { ...PHOTO_BLOCK, maxWidth: attachmentShape.maxWidth };
    parts.push({ key: 'attachment', part: held(attachment, room, 'attachment-hold') });
  }
  if (whole && shared !== null) {
    parts.push({
      key: 'shared',
      part: (
        <View style={CARD_BLOCK}>
          <SharedItemLongPressContext.Provider value={onOpenMenu ?? null}>
            {shared}
          </SharedItemLongPressContext.Provider>
        </View>
      ),
    });
  }
  if (state === 'processing') {
    parts.push({
      key: 'processing',
      part: (
        <View
          style={[PHOTO_BLOCK, { aspectRatio: SQUARE }]}
          onLayout={(event: LayoutChangeEvent) => {
            setSkeletonSide(event.nativeEvent.layout.width);
          }}
        >
          <Skeleton shape="block" width="full" height={skeletonSide ?? size.listRowMin} />
        </View>
      ),
    });
    parts.push({
      key: 'processing-words',
      part: (
        <Text role="caption" tone="secondary">
          {t('ui.message.processing')}
        </Text>
      ),
    });
  }
  if ((whole || state === 'processing') && words !== null) {
    parts.push({ key: 'text', part: held(words, TEXT_BLOCK, 'hold') });
  }
  if (state === 'blocked') {
    parts.push({
      key: 'blocked',
      part: (
        <View style={[BLOCKED, TEXT_BLOCK, { backgroundColor: theme.color.well }]}>
          <Text role="caption">{statusText ?? ''}</Text>
          {onDiscard === undefined ? null : (
            <View style={BUTTONS_IN_BUBBLE}>
              <Button
                variant="secondary"
                size="sm"
                label={t('ui.message.discard')}
                testID={`${testID}-discard`}
                onPress={onDiscard}
              />
            </View>
          )}
        </View>
      ),
    });
  }
  if (state === 'removed') {
    parts.push({
      key: 'removed',
      part: (
        <View style={[OUTLINED, TEXT_BLOCK, { borderColor: theme.color.ruleSoft }]}>
          <Text role="caption" tone="secondary">
            {statusText ?? ''}
          </Text>
        </View>
      ),
    });
  }
  if (state === 'collapsed') {
    parts.push({
      key: 'collapsed',
      part: (
        <View style={[BUBBLE, TEXT_BLOCK, theirsGround]}>
          <Text role="caption" tone="secondary">
            {statusText ?? ''}
          </Text>
          <View style={BUTTONS_IN_BUBBLE}>
            {onReveal === undefined ? null : (
              <Button
                variant="secondary"
                size="sm"
                label={t('ui.message.show')}
                testID={`${testID}-show`}
                onPress={onReveal}
              />
            )}
            {onBlock === undefined ? null : (
              <Button
                variant="quiet"
                size="sm"
                label={t('ui.message.block')}
                testID={`${testID}-block`}
                onPress={onBlock}
              />
            )}
            {onReport === undefined ? null : (
              <Button
                variant="quiet"
                size="sm"
                label={t('ui.message.report')}
                testID={`${testID}-report`}
                onPress={onReport}
              />
            )}
          </View>
        </View>
      ),
    });
  }
  if (state === 'pending') {
    parts.push({
      key: 'sending',
      part: (
        <Text role="meta" tone="secondary">
          {statusText ?? t('ui.message.sending')}
        </Text>
      ),
    });
  }
  if (state === 'sent' && statusText !== null) {
    parts.push({
      key: 'said',
      part: (
        <Text role="meta" tone="secondary" testID={`${testID}-said`}>
          {statusText}
        </Text>
      ),
    });
  }
  if (state === 'failed') {
    parts.push({
      key: 'failed',
      part: (
        <View style={[STATUS, TEXT_BLOCK]}>
          <Icon name="warning" size="small" tone="danger" />
          <View style={STATUS_WORDS}>
            <Text role="caption" tone="danger">
              {statusText ?? ''}
            </Text>
          </View>
        </View>
      ),
    });
  }
  // One that waits has them as well where it does not go by itself any more.
  // So has one that was sent, and may not have been read.
  const isAnswerable = state === 'failed' || state === 'pending' || state === 'sent';
  const again = retryLabel ?? t('ui.message.retry');
  const drop = discardLabel ?? t('ui.message.discard');
  if (isAnswerable && (onRetry !== undefined || onDiscard !== undefined)) {
    parts.push({
      key: 'failed-buttons',
      part: (
        <View style={BUTTONS}>
          {onRetry === undefined ? null : (
            <Button
              variant="secondary"
              size="sm"
              label={again}
              testID={`${testID}-retry`}
              onPress={onRetry}
            />
          )}
          {onDiscard === undefined ? null : (
            <Button
              variant="quiet"
              size="sm"
              label={drop}
              testID={`${testID}-discard`}
              onPress={onDiscard}
            />
          )}
        </View>
      ),
    });
  }

  // The more button is always a Tab stop. It is drawn only under a pointer or with the keyboard on
  // it, by a swap; a phone's screen reader opens the menu from the bubble's own actions.
  const showMore = hovered || moreFocused || preview.hovered === true || preview.focused === true;
  const more =
    onOpenMenu === undefined ? null : (
      <View
        style={showMore ? SHOWN : UNSHOWN}
        pointerEvents={showMore ? 'auto' : 'none'}
        {...UNSEEN_ON_PHONES}
      >
        <IconButton
          icon="more"
          variant="plain"
          size="sm"
          label={t('ui.more')}
          testID={`${testID}-more`}
          onPress={onOpenMenu}
          onFocusChange={setMoreFocused}
        />
      </View>
    );

  const actions: Action[] = [
    ...(isAnswerable && onRetry !== undefined
      ? [{ name: 'retry', label: again, run: onRetry }]
      : []),
    ...((isAnswerable || state === 'blocked') && onDiscard !== undefined
      ? [{ name: 'discard', label: drop, run: onDiscard }]
      : []),
    ...(state === 'collapsed' && onReveal !== undefined
      ? [{ name: 'show', label: t('ui.message.show'), run: onReveal }]
      : []),
    ...(state === 'collapsed' && onBlock !== undefined
      ? [{ name: 'block', label: t('ui.message.block'), run: onBlock }]
      : []),
    ...(state === 'collapsed' && onReport !== undefined
      ? [{ name: 'report', label: t('ui.message.report'), run: onReport }]
      : []),
    ...inside,
    ...(onOpenMenu === undefined ? [] : [{ name: 'menu', label: t('ui.more'), run: onOpenMenu }]),
  ];
  const group = {
    accessible: true,
    role: 'group',
    'aria-label': accessibilityLabel,
    testID,
    ...(actions.length === 0
      ? {}
      : {
          accessibilityActions: actions.map(({ name, label }) => ({ name, label })),
          onAccessibilityAction: (event: AccessibilityActionEvent): void => {
            actions.find((action) => action.name === event.nativeEvent.actionName)?.run();
          },
        }),
  } as const;

  const lines = parts.map(({ key, part }, at) => (
    <View key={key} style={line}>
      {part}
      {at === (author === null ? 0 : 1) ? more : null}
    </View>
  ));

  return (
    <View
      style={[ROW, { paddingHorizontal: layout.gutter }]}
      {...(onOpenMenu === undefined
        ? {}
        : {
            onPointerEnter: (): void => {
              setHovered(true);
            },
            onPointerLeave: (): void => {
              setHovered(false);
            },
          })}
    >
      {rises ? (
        <Animated.View style={[COLUMN, rise]} {...group}>
          {lines}
        </Animated.View>
      ) : (
        <View style={COLUMN} {...group}>
          {lines}
        </View>
      )}
    </View>
  );
}

/**
 * C-ThreadStamp: a quiet line of a thread that is no message. A time between two groups of
 * messages, centered, or the word that the last message was seen, at the end side under it.
 */
export function ThreadStamp({ text, align, testID }: ThreadStampProps): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View style={[STAMP, { paddingHorizontal: layout.gutter }]}>
      <Text
        role="meta"
        tone="secondary"
        align={align}
        {...(testID === undefined ? {} : { testID })}
      >
        {text}
      </Text>
    </View>
  );
}
