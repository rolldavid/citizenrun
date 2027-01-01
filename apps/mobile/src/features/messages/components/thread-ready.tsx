import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactElement, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useSharedWords } from '@/features/share';
import { SafetyOverlays } from '@/features/safety';
import { DetailsLayer, ReportDialog, SaveFileDialog } from '@/features/sealed';
import { useNow } from '@/lib/now';
import { hasFinePointer } from '@/lib/pointer';
import { sharedOf } from '@/lib/shared-of';
import { MessageBubble } from '@/ui/components/message-bubble';
import { Screen } from '@/ui/components/screen';
import { Tag } from '@/ui/components/tag';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, space } from '@/ui/tokens';

import type { ThreadMessage, ThreadReady, ThreadViewModel } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';
import { MessageAttachment } from './message-attachment';
import { presentMessage } from './present-message';
import type { BubbleCtx } from './present-message';
import { threadRows } from './present-message-rows';
import { withNotes } from './seal-rows';
import { threadAppBarProps } from './thread-app-bar';
import { THREAD_COLUMN } from './thread-column';
import { SealedRequest } from './sealed-request';
import { ThreadComposer } from './thread-composer';
import { DeleteConversationDialog, RemoveMessageDialog } from './thread-dialogs';
import { ThreadList } from './thread-list';
import { BubbleMenu, ConversationMenu } from './thread-menus';
import { useClipsEnd } from './use-clips-end';
import { useMessagePanes } from './use-message-panes';
import { useThreadToast } from './use-thread-toast';
import { useUnsentFelt } from './use-unsent-felt';

// What a thread draws once it has loaded: its messages, its composer, its menus and its dialogs.
// The screen loads it on demand, by './ready-parts' (D-448).

const NO_NOTES: NonNullable<ThreadReady['seal']>['notes'] = [];

type Ready = Extract<ThreadViewModel, { status: 'ready' }>;

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// One quiet line under the bar.
const UNVERIFIED: ViewStyle = { paddingVertical: space.x2 };
// What stands at the foot draws a hairline over itself: it lies on the foot's own, which runs the
// width of the pane.
const FOOT_COLUMN: ViewStyle = { ...THREAD_COLUMN, marginTop: -rule.hairline };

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
  const { conversation, other, composer, messages, attachments, block, toast, zone } = data;
  const seal = data.seal ?? null;
  const notes = seal?.notes ?? NO_NOTES;
  const removing = seal?.removing ?? null;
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
  // Counts the sends of this visit, and the deletions: each one brings the newest message into view.
  const [sent, setSent] = useState(0);

  useThreadToast(toast);
  useClipsEnd();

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

  const failed = useMemo(
    () => messages.items.flatMap(({ local, message }) => (local === 'failed' ? [message.id] : [])),
    [messages.items],
  );
  useUnsentFelt(other.user.id, failed);

  const hasOlder = messages.status !== 'end';
  const rows = useMemo(
    () =>
      withNotes(
        threadRows(
          messages.items,
          data.seenMessageId,
          conversation?.state === 'request_outgoing',
          { t, locale, now, zone },
          hasOlder,
        ),
        notes,
        (row) => (row.kind === 'bubble' ? row.key : null),
        hasOlder,
        { t, locale, now, zone },
      ),
    [
      notes,
      messages.items,
      hasOlder,
      data.seenMessageId,
      conversation?.state,
      t,
      locale,
      now,
      zone,
    ],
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
      standing: seal?.standing,
      onOpenMenu: openBubbleMenu,
      onBlock: () => {
        openBlock({ userId: otherId, handle: otherHandle });
      },
      onSaveFile: attachments.onSaveFile,
      links: attachments.links,
      drawAttachment: ({ message, local, localAttachment, file }, attachment, name) => (
        <MessageAttachment
          messageKey={message.id}
          attachment={attachment}
          local={localAttachment}
          isOwn={message.isOwn}
          isSent={local === null && file?.state !== 'gone' && file?.state !== 'damaged'}
          name={name}
          access={attachments}
        />
      ),
    }),
    [
      t,
      locale,
      now,
      zone,
      otherName,
      composer.linksAllowed,
      sharedWords,
      seal?.standing,
      openBubbleMenu,
      openBlock,
      otherId,
      otherHandle,
      attachments,
    ],
  );
  const renderBubble = useCallback(
    (message: ThreadMessage): ReactElement => <MessageBubble {...presentMessage(message, ctx)} />,
    [ctx],
  );

  const byId = (id: string | null): ThreadMessage | null =>
    id === null ? null : (messages.items.find((entry) => entry.message.id === id) ?? null);
  const menuMessage = byId(menuMessageId);

  const canWrite = seal !== null && seal.shut === null && composer.mode === 'open';
  // Somebody new waits for an answer. A screen reader hears it once, and the focus stays where it is.
  const asks = seal?.asks === true;
  const question = asks ? t('messages:request.question', { name: otherName }) : null;
  const wasAsked = useRef(false);
  useEffect(() => {
    if (question === null || wasAsked.current) return;
    wasAsked.current = true;
    AccessibilityInfo.announceForAccessibility(question);
  }, [question]);

  // A help thread whose candidate holds no approved claim says so once, as a tag.
  const unverified = data.unverifiedCandidate ? (
    <View
      style={[UNVERIFIED, THREAD_COLUMN, { paddingHorizontal: inPane ? layout.gutter : 0 }]}
      testID="messages.unverified"
    >
      <Tag
        variant="outline"
        label={t('common:notVerifiedTag')}
        said={t('messages:thread.unverified')}
      />
    </View>
  ) : null;

  // Beside the list a conversation opens ready to type in where there is a desktop's keyboard. On a
  // touch screen the field waits for a press: the focus would bring up a keyboard over the messages.
  const fieldTakesFocus = inPane && hasFinePointer() && canWrite && !asks;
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
      seal={seal}
      hasMessages={messages.items.length > 0}
      otherName={otherName}
      isFirst={vm.data.conversation === null}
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
        {asks ? (
          <View style={{ marginHorizontal: -layout.gutter }}>
            <SealedRequest
              composer={composer}
              otherName={otherName}
              stale={vm.stale}
              onBlock={() => {
                block.onOpen({ userId: other.user.id, handle: other.user.handle });
              }}
            />
          </View>
        ) : null}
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
            empty={null}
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
        isSealed={seal !== null}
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
        sealedWith={seal === null ? null : otherName}
        onCancel={() => {
          setDeleteOpen(false);
        }}
        onConfirm={() => {
          setDeleteOpen(false);
          // A text that came in at this moment keeps the chat here, and is to be seen.
          setSent((count) => count + 1);
          data.onDeleteConversation();
        }}
      />
      <RemoveMessageDialog
        open={removeOpen || removing !== null}
        sealedWith={seal === null ? null : otherName}
        onCancel={() => {
          setRemoveOpen(false);
          removing?.onClose();
        }}
        onConfirm={() => {
          setRemoveOpen(false);
          if (removing === null) byId(removeId)?.onRemove?.();
          else removing.onConfirm();
        }}
      />
      {seal?.details == null ? null : <DetailsLayer vm={seal.details} />}
      {seal == null ? null : <ReportDialog report={seal.report} />}
      {seal?.saving === undefined ? null : (
        <SaveFileDialog
          open={seal.saving !== null}
          name={seal.saving?.name ?? ''}
          onCancel={() => {
            seal.saving?.onClose();
          }}
          onConfirm={() => {
            seal.saving?.onConfirm();
          }}
        />
      )}
      <SafetyOverlays report={data.report} block={block} />
    </>
  );
}
