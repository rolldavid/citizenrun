import { formatNumber } from '@citizenrun/shared';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { hasFinePointer } from '@/lib/pointer';
import { useBottomRoom } from '@/ui/bottom-room';
import { Button } from '@/ui/components/button';
import { GrowingField } from '@/ui/components/growing-field';
import type { FieldKey, GrowingFieldHandle } from '@/ui/components/growing-field';
import { IconButton } from '@/ui/components/icon-button';
import { Menu } from '@/ui/components/menu';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { pageElement } from '@/ui/page-element';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';
import { useKeepsFocus } from '@/ui/use-keeps-focus';

import type { ChatAttachmentKind, ChosenAttachment } from '../view-models/thread.types';

import { AttachmentCard } from './attachment-card';
import { useEmojiPanel, useEmojiPanelAhead } from './emoji-panel-loader';
import { useInboxT } from './inbox-t';
import { charactersOver, hasMeaning, insertAt, sendsOnKey } from './message-text';

export type MessageBarProps = {
  /** What was written before and not sent: read once, as the bar is drawn. */
  draft: string;
  onDraftChange: (text: string) => void;
  /** What the field asks for: its placeholder and its accessible name. */
  placeholder: string;
  /** The field takes the focus as the bar is drawn. */
  takesFocus: boolean;
  /** The first message of a pair is written here: it makes their conversation, which opens in place of this. */
  isFirst?: boolean;
  /** The most characters of a message, as the server counts them. */
  most: number;
  /** What can be sent here besides words; empty where a thread takes words alone. */
  attach: readonly ChatAttachmentKind[];
  /** Called inside the press: a browser opens its picker only then. */
  onAttach: (kind: ChatAttachmentKind) => void;
  attachment: ChosenAttachment | null;
  onRetryAttachment: () => void;
  onRemoveAttachment: () => void;
  /** Something of the app that goes with the message, drawn with its own way to take it off. */
  shared: ReactElement | null;
  /** What stands over everything else of the bar: the message that is being answered. */
  over?: ReactElement | null;
  /** Escape takes away what stands over the bar. */
  onEscape?: (() => void) | null;
  /** Each new value puts the focus into the field. */
  focusRequest?: number;
  /** Why nothing can be sent for a while; what is typed stays. */
  wait?: string | null;
  /** A file is held over the window, and this thread would take it. */
  dragging: boolean;
  /** Sends the words, or an empty text where the attachment or the shared item goes by itself. */
  onSend: (text: string) => void;
};

/** The most lines the field grows to, and in a window as low as a phone on its side. */
const LINES_MOST = 5;
const LINES_LOW = 2;
const LOW_WINDOW = 480;
/** The count shows once this few characters are left. */
export const COUNT_FROM_END = 100;
/** The emojis over the bar: as wide and as high as this at most, and never more than half of a window. */
const PANEL_WIDTH = 8 * size.target;
const PANEL_HEIGHT = 7 * size.target;
const HALF = 0.5;

/**
 * The first message of a pair makes their conversation, whose page takes the place of the one it was
 * written on, with a bar of its own once it is read. Whoever was still writing goes on there: held for
 * as long as that page may take, and for one bar.
 */
const GOES_ON_MS = 3_000;
let goesOn: ReturnType<typeof setTimeout> | null = null;

function stopGoingOn(): boolean {
  const was = goesOn;
  if (was !== null) clearTimeout(was);
  goesOn = null;
  return was !== null;
}

/** Test seam: no bar of an earlier test is still being written in. Production code never calls it. */
export function resetMessageBarForTests(): void {
  stopGoingOn();
}

// The controls stay at the foot of the row as the field grows, level with its last line.
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'flex-end', gap: space.x1 };
const BESIDE: ViewStyle = { height: size.input, justifyContent: 'center' };
// As high as the row it stands in for, so the thread over it is as tall either way.
const CLOSED: ViewStyle = {
  minHeight: size.input,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
};
const CLOSED_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const COUNT: ViewStyle = { marginBottom: space.x1, alignItems: 'flex-end' };
// In a narrow window the emojis take their room from the thread, whose last message stays in view.
const PANEL: ViewStyle = { overflow: 'hidden' };
const PANEL_IN_FLOW: ViewStyle = { ...PANEL, marginBottom: space.x2, borderRadius: radius.control };
const PANEL_OVER: ViewStyle = {
  ...PANEL,
  position: 'absolute',
  bottom: '100%',
  marginBottom: space.x2,
  width: PANEL_WIDTH,
  borderRadius: radius.row,
  zIndex: z.sticky,
};
const WAITING: ViewStyle = { padding: space.x3, gap: space.x2, alignItems: 'stretch' };
const DROP: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.card,
  borderWidth: rule.control,
  alignItems: 'center',
  justifyContent: 'center',
};

/** The bar's own ground and room, which it keeps in every state of a thread. */
function useBarStyle(typing: boolean): ViewStyle {
  const theme = useTheme();
  const layout = useBreakpoint();
  const under = useBottomRoom(typing);
  return {
    backgroundColor: theme.color.bg,
    borderTopWidth: rule.hairline,
    borderTopColor: theme.color.ruleSoft,
    paddingTop: space.x2,
    paddingBottom: space.x2 + under,
    // On a phone the field needs the room more than the bar needs the column's edge.
    paddingHorizontal: layout.breakpoint === 'compact' ? space.x3 : layout.gutter,
  };
}

/** The bar where nothing can be written: one sentence in the place of the field that says why. */
export function ClosedBar({
  text,
  action = null,
  testID,
}: {
  text: string;
  /** The one thing a person can do about it. */
  action?: { label: string; onPress: () => void; busy: boolean; testID: string } | null;
  testID: string;
}): JSX.Element {
  const style = useBarStyle(false);
  return (
    <View style={style}>
      <View style={CLOSED}>
        <View style={CLOSED_WORDS}>
          <Text role="caption" tone="secondary" testID={testID}>
            {text}
          </Text>
        </View>
        {action === null ? null : <Button variant="primary" size="md" {...action} />}
      </View>
    </View>
  );
}

/** A control of the bar: a press on it leaves the focus, and a phone's keyboard, in the field. */
function KeepsKeyboard({
  style,
  children,
}: {
  style?: ViewStyle;
  children: ReactNode;
}): JSX.Element {
  const view = useKeepsFocus(true);
  return (
    <View ref={view} style={style}>
      {children}
    </View>
  );
}

/** The "+" of the bar: a menu of what can be sent, or the photo picker itself where photos are all. */
function AttachButton({
  kinds,
  onAttach,
}: {
  kinds: readonly ChatAttachmentKind[];
  onAttach: (kind: ChatAttachmentKind) => void;
}): JSX.Element {
  const { t } = useInboxT();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const only = kinds.length === 1 ? kinds[0] : undefined;
  const items = [
    { id: 'photo', label: t('messages:composer.photo'), icon: 'image' },
    { id: 'video', label: t('messages:composer.video'), icon: 'play' },
    { id: 'file', label: t('messages:composer.file'), icon: 'doc' },
  ] as const;
  return (
    <>
      <View ref={anchor} style={BESIDE} collapsable={false}>
        <IconButton
          icon="plus"
          variant="tint"
          label={only === 'photo' ? t('common:ui.composer.image') : t('messages:composer.attach')}
          onPress={() => {
            if (only === undefined) setOpen(true);
            else onAttach(only);
          }}
          testID="messages.attach"
        />
      </View>
      {only === undefined ? (
        <Menu
          open={open}
          onClose={() => {
            setOpen(false);
          }}
          anchor={anchor}
          placement="above-start"
          label={t('messages:composer.attach')}
          items={items
            .filter(({ id }) => kinds.includes(id))
            .map((item) => ({
              ...item,
              onSelect: () => {
                onAttach(item.id);
              },
            }))}
          testID="messages.attach-menu"
        />
      ) : null}
    </>
  );
}

/**
 * The bar a message is written in, the same at the foot of every thread. From its start: "+" adds
 * what is sent besides words, the emojis open over the bar and go in where the caret stands, and
 * the field grows up from its place to a few lines. The arrow stands inside the field, at its end,
 * while something can be sent: words, an emoji, an attachment that is ready or a shared item. It is
 * the one way to send, it is not drawn otherwise, and nothing moves as it comes and goes. On a
 * computer Enter sends and Shift with Enter makes a line.
 *
 * What is typed is held here and handed on as it changes, and nothing of it is written anywhere else.
 */
export function MessageBar({
  draft,
  onDraftChange,
  placeholder,
  takesFocus,
  isFirst = false,
  most,
  attach,
  onAttach,
  attachment,
  onRetryAttachment,
  onRemoveAttachment,
  shared,
  over: above = null,
  onEscape = null,
  focusRequest = 0,
  wait = null,
  dragging,
  onSend,
}: MessageBarProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t, locale } = useInboxT();
  const [value, setValue] = useState(draft);
  const [typing, setTyping] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const field = useRef<GrowingFieldHandle>(null);
  const bar = useRef<ViewInstance>(null);
  const countId = useId();
  const style = useBarStyle(typing);
  // The text as of the last key or emoji: two quick presses each find the other's.
  const written = useRef(value);
  // The field had the focus when the emojis took a phone's keyboard away.
  const goesBack = useRef(false);
  // As the thread opened: a window that changes its width moves the focus nowhere.
  const [takes] = useState(takesFocus);
  useEmojiPanelAhead(true);
  const { parts, failed, retry } = useEmojiPanel(panelOpen);

  // After the heading of a page that has just opened, which takes the focus too.
  useEffect(() => {
    if (stopGoingOn() || takes) field.current?.focus();
  }, [takes]);

  const movesOn = useRef(false);
  useLayoutEffect(() => {
    const handle = field.current;
    return () => {
      stopGoingOn();
      if (movesOn.current && handle?.isFocused() === true) {
        goesOn = setTimeout(stopGoingOn, GOES_ON_MS);
      }
    };
  }, []);

  const lastFocusRequest = useRef(focusRequest);
  useEffect(() => {
    if (lastFocusRequest.current === focusRequest) return;
    lastFocusRequest.current = focusRequest;
    field.current?.focus();
  }, [focusRequest]);

  const write = useCallback(
    (text: string): void => {
      written.current = text;
      setValue(text);
      onDraftChange(text);
    },
    [onDraftChange],
  );

  const over = charactersOver(value, most);
  const left = most - Array.from(value).length;
  const meant = hasMeaning(value);
  const canSend =
    wait === null &&
    over === 0 &&
    (attachment === null ? meant || shared !== null : attachment.status === 'ready');
  const lines = layout.height < LOW_WINDOW ? LINES_LOW : LINES_MOST;

  const closePanel = (): void => {
    setPanelOpen(false);
    if (goesBack.current || hasFinePointer()) field.current?.focus();
    goesBack.current = false;
  };
  const togglePanel = (): void => {
    if (panelOpen) {
      closePanel();
      return;
    }
    if (hasFinePointer()) {
      // With a mouse the focus stands in the field, so what is typed next goes in too.
      field.current?.focus();
    } else {
      goesBack.current = field.current?.isFocused() ?? false;
      field.current?.blur();
    }
    setPanelOpen(true);
  };
  const pick = (emoji: string): void => {
    const next = insertAt(
      written.current,
      field.current?.selection() ?? { start: written.current.length, end: written.current.length },
      emoji,
    );
    playHaptic('selection');
    field.current?.placeCaret(next.caret);
    write(next.text);
  };

  const send = (): void => {
    if (!canSend) return;
    playHaptic('light');
    onSend(hasMeaning(written.current) ? written.current : '');
    write('');
    movesOn.current = isFirst;
    // The arrow leaves with what it sent, and the press left the focus in the field. Where the arrow
    // had it, the next words begin in the field; a phone's keyboard comes up for nobody who had put
    // it away.
    if (hasFinePointer()) field.current?.focus();
  };
  const onKey = (key: FieldKey): boolean => {
    if (key.key === 'Escape' && panelOpen) {
      closePanel();
      return true;
    }
    if (key.key === 'Escape' && onEscape !== null) {
      onEscape();
      return true;
    }
    if (!sendsOnKey(key, hasFinePointer())) return false;
    send();
    return true;
  };

  const inFlow = layout.breakpoint === 'compact';
  // A press beside the bar puts away the emojis that lie over the thread, as it does any small
  // window, and with a mouse those in a narrow window too.
  const closesBeside = panelOpen && (!inFlow || hasFinePointer());
  useLayoutEffect(() => {
    const element = closesBeside ? pageElement(bar.current) : null;
    if (element === null) return undefined;
    const page = element.ownerDocument;
    const press = (event: Event): void => {
      if (event.target instanceof Node && !element.contains(event.target)) setPanelOpen(false);
    };
    page.addEventListener('mousedown', press);
    return () => {
      page.removeEventListener('mousedown', press);
    };
  }, [closesBeside]);

  const panel = panelOpen ? (
    <View
      style={[
        inFlow ? PANEL_IN_FLOW : [PANEL_OVER, { left: layout.gutter }],
        {
          height: Math.min(PANEL_HEIGHT, Math.round(layout.height * HALF)),
          backgroundColor: theme.color.surface,
        },
        inFlow ? null : elevationStyle(theme.name, 'overlay'),
      ]}
    >
      {parts !== null ? (
        <parts.EmojiPanel searches={hasFinePointer()} onPick={pick} onClose={closePanel} />
      ) : failed ? (
        <View style={WAITING}>
          <Text role="caption" tone="secondary">
            {t('messages:emoji.failed')}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            label={t('common:ui.retry')}
            onPress={retry}
            testID="messages.emoji-retry"
          />
        </View>
      ) : (
        <View style={WAITING}>
          <Skeleton shape="block" height={size.attachmentPreview} />
        </View>
      )}
    </View>
  ) : null;

  const counts = over > 0 || left <= COUNT_FROM_END;
  return (
    <View ref={bar} style={style} testID="messages.composer-row">
      {panel}
      {above}
      {attachment === null ? null : (
        <AttachmentCard
          attachment={attachment}
          onRetry={onRetryAttachment}
          onRemove={onRemoveAttachment}
        />
      )}
      {attachment === null ? shared : null}
      {wait === null ? null : (
        <View style={COUNT}>
          <Text role="caption" tone="secondary" tabular={true} testID="messages.composer-wait">
            {wait}
          </Text>
        </View>
      )}
      {counts ? (
        // Past the most the line is a new element, which is said once, at the next pause.
        <View
          key={over > 0 ? 'over' : 'count'}
          nativeID={countId}
          style={COUNT}
          accessibilityLiveRegion={over > 0 ? 'polite' : undefined}
          aria-live={over > 0 ? 'polite' : undefined}
        >
          <Text
            role="caption"
            tone={over > 0 ? 'danger' : 'secondary'}
            tabular={true}
            testID="messages.composer-count"
          >
            {over > 0
              ? t('messages:composer.over', { count: over, n: formatNumber(over, locale) })
              : t('common:ui.field.count', { count: most - left, max: most })}
          </Text>
        </View>
      ) : null}
      <View>
        <View style={ROW}>
          {attach.length === 0 ? null : <AttachButton kinds={attach} onAttach={onAttach} />}
          <KeepsKeyboard style={BESIDE}>
            <IconButton
              icon="smile"
              {...(panelOpen ? { tone: 'brand' as const } : {})}
              label={panelOpen ? t('messages:emoji.close') : t('messages:emoji.open')}
              onPress={togglePanel}
              testID="messages.emoji"
            />
          </KeepsKeyboard>
          <GrowingField
            ref={field}
            value={value}
            onChangeText={write}
            placeholder={placeholder}
            lines={lines}
            onKey={onKey}
            onFocusChange={(focused) => {
              setTyping(focused);
              // A phone's keyboard takes the place of the emojis.
              if (focused && !hasFinePointer()) setPanelOpen(false);
            }}
            describedBy={counts ? countId : undefined}
            trailing={
              canSend ? (
                <KeepsKeyboard>
                  <IconButton
                    icon="send"
                    variant="primary"
                    size="sm"
                    label={t('common:ui.composer.send')}
                    onPress={send}
                    testID="messages.send"
                  />
                </KeepsKeyboard>
              ) : null
            }
            testID="messages.composer"
          />
        </View>
        {dragging ? (
          <View
            style={[
              DROP,
              { backgroundColor: theme.color.tintBlue, borderColor: theme.color.focusRing },
            ]}
            pointerEvents="none"
            testID="messages.composer-drop"
          >
            <Text role="label" tone="onTintBlue">
              {t('messages:composer.drop')}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
