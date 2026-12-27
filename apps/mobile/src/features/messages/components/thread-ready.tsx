import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactElement, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useSharedWords } from '@/features/share';
import { SafetyOverlays } from '@/features/safety';
import { useNow } from '@/lib/now';
import { hasFinePointer } from '@/lib/pointer';
import { sharedOf } from '@/lib/shared-of';
import { MessageBubble } from '@/ui/components/message-bubble';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { playHaptic } from '@/ui/haptic';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, space } from '@/ui/tokens';

import type { ThreadMessage, ThreadToast, ThreadViewModel } from '../view-models/thread.types';

import { errorSentence, useInboxT } from './inbox-t';
import { presentMessage } from './present-message';
import type { BubbleCtx } from './present-message';
import { threadRows } from './present-message-rows';
import { threadAppBarProps } from './thread-app-bar';
import { THREAD_COLUMN } from './thread-column';
import { ThreadComposer } from './thread-composer';
import { DeleteConversationDialog, RemoveMessageDialog } from './thread-dialogs';
import { ThreadList } from './thread-list';
import { BubbleMenu, ConversationMenu } from './thread-menus';
import { useMessagePanes } from './use-message-panes';

// What a thread draws once it has loaded: its messages, its composer, its menus and its dialogs.
// The screen loads it on demand, by './thread-ready-loader' (D-448).

type Ready = Extract<ThreadViewModel, { status: 'ready' }>;

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const NEW_PAIR: ViewStyle = { paddingTop: space.x4 };
// One quiet line under the bar.
const UNVERIFIED: ViewStyle = { paddingVertical: space.x2 };
// What stands at the foot draws a hairline over itself: it lies on the foot's own, which runs the
// width of the pane.
const FOOT_COLUMN: ViewStyle = { ...THREAD_COLUMN, marginTop: -rule.hairline };

/** The words and the kind of a one-shot message of the thread. */
function toastOf(toast: ThreadToast, t: TFunction): { kind: 'warning' | 'error'; text: string } {
  switch (toast.kind) {
    case 'photoOnly':
      return { kind: 'warning', text: t('messages:photo.only') };
    case 'error':
      return { kind: 'error', text: errorSentence(toast.code, t) };
    case 'upload':
      switch (toast.copy) {
        case 'failed':
          return { kind: 'error', text: t('common:device.upload.failed') };
        case 'prepareFailed':
          return { kind: 'error', text: t('common:device.upload.prepareFailed') };
        case 'photoTooLarge':
          return { kind: 'error', text: t('common:device.upload.photoTooLarge') };
        case 'unsupportedFormat':
          return { kind: 'error', text: t('common:device.upload.unsupportedFormat') };
        case 'photosBlocked':
          return { kind: 'error', text: t('common:device.photos.blocked') };
        default:
          return assertNever(toast.copy);
      }
    default:
      return assertNever(toast);
  }
}

/** The thread itself: the bar, the messages, what stands at its foot, and its menus and dialogs. */
export function ReadyThread({
  vm,
  onBack,
}: {
  vm: Ready;
  onBack: (() => void) | null;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const layout = useBreakpoint();
  const now = useNow();
  const { data } = vm;
  const { conversation, other, composer, messages, block, toast, zone } = data;
  const otherName = other.user.name ?? other.user.handle;
  const panes = useMessagePanes();
  const theme = useTheme();
  // The messages, the line over them and the composer keep one column in the middle of the pane.
  const inPane = panes !== null;

  const menuAnchor = useRef<HostInstance | null>(null);
  // What a message's menu stands by before any bubble was drawn: nothing.
  const noAnchor = useRef<HostInstance | null>(null);
  // By message id, the box at each drawn bubble's side. The list fills it as it draws.
  const [bubbleRefs] = useState(() => new Map<string, RefObject<HostInstance | null>>());
  const [menuOpen, setMenuOpen] = useState(false);
  // The message whose menu was opened last, and whether that menu is still open: a menu that is
  // closing keeps its rows.
  const [menuMessageId, setMenuMessageId] = useState<string | null>(null);
  const [bubbleMenuOpen, setBubbleMenuOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  // Counts the sends of this visit: each one brings the newest message into view.
  const [sent, setSent] = useState(0);

  // A one-shot message reaches the screen as a toast: each new one is shown once.
  const seq = toast?.seq ?? null;
  const said = toast === null ? null : toastOf(toast, t);
  const saidKind = said?.kind ?? null;
  const saidText = said?.text ?? null;
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (seq === null || saidKind === null || saidText === null || shown.current === seq) {
      return;
    }
    shown.current = seq;
    showToast({ kind: saidKind, text: saidText });
  }, [seq, saidKind, saidText]);

  // A message that arrives while the thread is open is said once to a screen reader.
  const announced = useRef(new Set<string>());
  const announcement = t('messages:thread.announce', { name: otherName });
  useEffect(() => {
    let arrived = false;
    for (const entry of messages.items) {
      if (entry.enter === 'incoming' && !announced.current.has(entry.message.id)) {
        announced.current.add(entry.message.id);
        arrived = true;
      }
    }
    if (arrived) {
      AccessibilityInfo.announceForAccessibility(announcement);
    }
  }, [messages.items, announcement]);

  // A message that was not sent is felt once, when its send fails (DS-haptics). One that had
  // already failed when this thread was drawn plays nothing, and a retry that fails is felt again.
  const threadId = other.user.id;
  const unsent = useRef<{ threadId: string; ids: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    const ids = new Set<string>();
    for (const entry of messages.items) {
      if (entry.local === 'failed') ids.add(entry.message.id);
    }
    const before = unsent.current;
    unsent.current = { threadId, ids };
    if (before === null || before.threadId !== threadId) return;
    for (const id of ids) {
      if (!before.ids.has(id)) {
        playHaptic('warning');
        return;
      }
    }
  }, [messages.items, threadId]);

  const rows = useMemo(
    () =>
      threadRows(messages.items, data.seenMessageId, conversation?.state === 'request_outgoing', {
        t,
        locale,
        now,
        zone,
      }),
    [messages.items, data.seenMessageId, conversation?.state, t, locale, now, zone],
  );

  const openBubbleMenu = useCallback((messageId: string): void => {
    setMenuMessageId(messageId);
    setBubbleMenuOpen(true);
  }, []);
  const otherId = other.user.id;
  const otherHandle = other.user.handle;
  const openBlock = block.onOpen;
  const sharedWords = useSharedWords(
    messages.items.some(({ message: { shared } }) =>
      shared?.type === 'post' && shared.post !== null ? sharedOf(shared.post) !== null : false,
    ),
  );
  const ctx = useMemo<BubbleCtx>(
    () => ({
      t,
      locale,
      now,
      zone,
      otherName,
      linksAllowed: composer.linksAllowed,
      sharedWords,
      onOpenMenu: openBubbleMenu,
      onBlock: () => {
        openBlock({ userId: otherId, handle: otherHandle });
      },
    }),
    [
      t,
      locale,
      now,
      zone,
      otherName,
      composer.linksAllowed,
      sharedWords,
      openBubbleMenu,
      openBlock,
      otherId,
      otherHandle,
    ],
  );
  const renderBubble = useCallback(
    (message: ThreadMessage): ReactElement => <MessageBubble {...presentMessage(message, ctx)} />,
    [ctx],
  );

  const byId = (id: string | null): ThreadMessage | null =>
    id === null ? null : (messages.items.find((entry) => entry.message.id === id) ?? null);
  const menuMessage = byId(menuMessageId);

  // A pair with no conversation yet: one line says what the first message will start.
  const empty =
    conversation === null ? (
      <View style={[NEW_PAIR, { paddingHorizontal: layout.gutter }]}>
        <Text role="caption" tone="secondary" testID="messages.thread-new">
          {data.startMode === 'request'
            ? t('messages:thread.newRequest')
            : t('messages:thread.newActive')}
        </Text>
      </View>
    ) : null;

  // A help thread whose candidate holds no approved claim says so once, in plain words.
  const unverified = data.unverifiedCandidate ? (
    <View style={[UNVERIFIED, THREAD_COLUMN, { paddingHorizontal: inPane ? layout.gutter : 0 }]}>
      <Text role="caption" tone="secondary" testID="messages.unverified">
        {t('messages:thread.unverified')}
      </Text>
    </View>
  ) : null;

  // Beside the list a conversation opens ready to type in where there is a desktop's keyboard. On a
  // touch screen the field waits for a press: the focus would bring up a keyboard over the messages.
  const fieldTakesFocus = inPane && hasFinePointer() && composer.mode === 'open';
  const appBar: AppBarProps = {
    ...threadAppBarProps({
      other,
      fieldTakesFocus,
      onBack,
      onOpenMenu: () => {
        setMenuOpen(true);
      },
      t,
    }),
    // The conversation's menu stands by the bar's button.
    actionRef: menuAnchor,
    besidePane: inPane,
  };
  const foot = (
    <ThreadComposer
      composer={composer}
      stale={vm.stale}
      readyFor={fieldTakesFocus ? otherName : null}
      onSent={() => {
        setSent((count) => count + 1);
      }}
    />
  );

  return (
    <>
      <Screen
        width={inPane ? 'full' : 'column'}
        scroll={false}
        appBar={appBar}
        footer={
          <View style={{ borderTopWidth: rule.hairline, borderTopColor: theme.color.ruleSoft }}>
            <View style={FOOT_COLUMN}>{foot}</View>
          </View>
        }
        offline={vm.stale}
        onRetry={data.onRefresh}
        testID="messages.thread-screen"
      >
        {unverified}
        {/* The list runs the whole width of the column, and each line of it keeps the gutter. */}
        <View style={[FILL, { marginHorizontal: -layout.gutter }]}>
          <ThreadList
            rows={rows}
            status={messages.status}
            onEndReached={messages.onEndReached}
            onRetryMore={messages.onRetryMore}
            onVisibleChange={data.onVisibleChange}
            scrollToEndRequest={sent}
            renderBubble={renderBubble}
            empty={empty}
            bubbleRefs={bubbleRefs}
          />
        </View>
      </Screen>
      <ConversationMenu
        vm={data}
        open={menuOpen}
        onClose={() => {
          setMenuOpen(false);
        }}
        anchor={menuAnchor}
        onAskDelete={() => {
          setDeleteOpen(true);
        }}
      />
      <BubbleMenu
        message={menuMessage}
        open={bubbleMenuOpen}
        onClose={() => {
          setBubbleMenuOpen(false);
        }}
        anchor={(menuMessageId === null ? undefined : bubbleRefs.get(menuMessageId)) ?? noAnchor}
        onAskRemove={() => {
          setRemoveId(menuMessageId);
          setRemoveOpen(true);
        }}
      />
      <DeleteConversationDialog
        open={deleteOpen}
        onCancel={() => {
          setDeleteOpen(false);
        }}
        onConfirm={() => {
          setDeleteOpen(false);
          data.onDeleteConversation();
        }}
      />
      <RemoveMessageDialog
        open={removeOpen}
        onCancel={() => {
          setRemoveOpen(false);
        }}
        onConfirm={() => {
          setRemoveOpen(false);
          byId(removeId)?.onRemove?.();
        }}
      />
      <SafetyOverlays report={data.report} block={block} />
    </>
  );
}
