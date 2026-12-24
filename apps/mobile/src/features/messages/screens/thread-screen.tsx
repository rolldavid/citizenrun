import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactElement, ReactNode, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { SafetyOverlays } from '@/features/safety';
import { goBack } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { MessageBubble } from '@/ui/components/message-bubble';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { playHaptic } from '@/ui/haptic';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, space } from '@/ui/tokens';

import { errorSentence, useInboxT } from '../components/inbox-t';
import { presentMessage } from '../components/present-message';
import type { BubbleCtx } from '../components/present-message';
import { threadRows } from '../components/present-message-rows';
import { threadAppBarProps } from '../components/thread-app-bar';
import { THREAD_COLUMN } from '../components/thread-column';
import { ThreadComposer } from '../components/thread-composer';
import { DeleteConversationDialog, RemoveMessageDialog } from '../components/thread-dialogs';
import { ThreadList } from '../components/thread-list';
import { BubbleMenu, ConversationMenu } from '../components/thread-menus';
import { ThreadSkeleton } from '../components/thread-skeleton';
import { useMessagePanes } from '../components/use-message-panes';
import type { ThreadMessage, ThreadToast, ThreadViewModel } from '../view-models/thread.types';
import { useThreadViewModel } from '../view-models/use-thread-view-model';

type Ready = Extract<ThreadViewModel, { status: 'ready' }>;

/** Where Back leads when the thread was opened by its address. */
const INBOX = '/messages';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const STATE: ViewStyle = { paddingTop: space.x4 };
const NEW_PAIR: ViewStyle = { paddingTop: space.x4 };
// One quiet line under the bar.
const UNVERIFIED: ViewStyle = { paddingVertical: space.x2 };
// What stands at the foot draws a hairline over itself: it lies on the foot's own, which runs the
// width of the pane.
const FOOT_COLUMN: ViewStyle = { ...THREAD_COLUMN, marginTop: -rule.hairline };

/** Leaves the thread: back to where it was opened from, or to the inbox. */
function leave(): void {
  goBack(INBOX);
}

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

/** The frame of a thread state with no thread to draw: a bar with the way back, and one message. */
function StateFrame({
  onBack,
  children,
}: {
  onBack: (() => void) | null;
  children: ReactNode;
}): JSX.Element {
  const panes = useMessagePanes();
  return (
    <Screen
      width={panes === null ? 'column' : 'full'}
      appBar={{ variant: 'screen', title: null, onBack }}
      testID="messages.thread-screen"
    >
      <View style={STATE}>{children}</View>
    </Screen>
  );
}

/** The thread itself: the bar, the messages, what stands at its foot, and its menus and dialogs. */
function ReadyThread({ vm, onBack }: { vm: Ready; onBack: (() => void) | null }): JSX.Element {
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
  const ctx = useMemo<BubbleCtx>(
    () => ({
      t,
      locale,
      now,
      zone,
      otherName,
      linksAllowed: composer.linksAllowed,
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

  const appBar: AppBarProps = {
    ...threadAppBarProps({
      other,
      onBack,
      onOpenMenu: () => {
        setMenuOpen(true);
      },
      t,
    }),
    // The conversation's menu stands by the bar's button.
    actionRef: menuAnchor,
  };
  const foot = (
    <ThreadComposer
      composer={composer}
      stale={vm.stale}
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

/**
 * SCR-messages-id: every state of a thread, drawn from its view-model. On a phone it is a
 * screen of its own with a way back; on a wider screen it is the right pane beside the list of
 * conversations, with none. The document's title names Messages and never the other member.
 */
export function ThreadScreenView({ vm }: { vm: ThreadViewModel }): JSX.Element {
  const { t } = useInboxT();
  const panes = useMessagePanes();
  const onBack = panes === null ? leave : null;
  // Beside the list of conversations a state draws no chair.
  const art = panes === null ? 'chair' : 'none';

  const content = (): JSX.Element => {
    switch (vm.status) {
      case 'loading':
        return <ThreadSkeleton onBack={onBack} />;
      case 'error':
        return (
          <StateFrame onBack={onBack}>
            {vm.code === 'not_found' ? (
              <EmptyState
                kind="empty"
                art={art}
                headingLevel={1}
                title={t('messages:thread.notFound')}
                testID="messages.thread-not-found"
              />
            ) : (
              <EmptyState
                kind="error"
                art={art}
                headingLevel={1}
                title={t('common:states.errorTitle')}
                body={errorSentence(vm.code, t)}
                action={{
                  label: t('common:ui.retry'),
                  onPress: vm.onRetry,
                  testID: 'messages.thread-retry',
                }}
              />
            )}
          </StateFrame>
        );
      case 'offline':
        return (
          <StateFrame onBack={onBack}>
            <EmptyState
              art={art}
              headingLevel={1}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: 'messages.thread-retry',
              }}
            />
          </StateFrame>
        );
      case 'ready':
        return <ReadyThread vm={vm} onBack={onBack} />;
      default:
        return assertNever(vm);
    }
  };

  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {content()}
    </>
  );
}

/** SCR-messages-id: the route's screen. Another thread is another screen, with nothing kept. */
export function ThreadScreen({ routeId }: { routeId: string }): JSX.Element {
  return <ThreadScreenView key={routeId} vm={useThreadViewModel(routeId)} />;
}
