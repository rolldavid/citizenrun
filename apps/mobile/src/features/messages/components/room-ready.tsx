import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { SafetyOverlays } from '@/features/safety';
import { DetailsLayer, ReportDialog } from '@/features/sealed';
import { useNow } from '@/lib/now';
import { hasFinePointer } from '@/lib/pointer';
import { MessageBubble } from '@/ui/components/message-bubble';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, space } from '@/ui/tokens';

import type { RoomEntry, RoomMember, RoomReady } from '../view-models/room.types';

import type { BubbleRefs } from './bubble-anchor';
import type { GroupParts } from './group-parts';
import { useInboxT } from './inbox-t';
import { MessageAttachment } from './message-attachment';
import { authorName, presentRoomHead, presentRoomMessage, roomRows } from './present-room';
import type { RoomBubbleCtx } from './present-room';
import { AudienceStrip, roomAppBarProps } from './room-bar';
import { RoomComposerBar, shutOf } from './room-composer';
import { RoomList } from './room-list';
import { withNotes } from './seal-rows';
import { RoomBubbleMenu, RoomMenu } from './room-menus';
import { OutsideRoom } from './room-outside';
import { THREAD_COLUMN } from './thread-column';
import { DeleteConversationDialog, LeaveChatDialog, RemoveMessageDialog } from './thread-dialogs';
import { useClipsEnd } from './use-clips-end';
import { useMessagePanes } from './use-message-panes';
import { useThreadToast } from './use-thread-toast';
import { useUnsentFelt } from './use-unsent-felt';

// What a group or a discussion draws once it has loaded. The screen loads it on demand (D-448).

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const EMPTY: ViewStyle = { paddingTop: space.x4 };
// What stands at the foot draws a hairline over itself: it lies on the foot's own, which runs the
// width of the pane.
const FOOT_COLUMN: ViewStyle = { ...THREAD_COLUMN, marginTop: -rule.hairline };

const NO_NOTES: NonNullable<RoomMember['seal']>['notes'] = [];

type Shown = { data: RoomReady; stale: boolean };

/** Says once to a screen reader that something came, however much came with it. */
function useAnnouncement(entries: readonly RoomEntry[]): void {
  const { t } = useInboxT();
  const told = useRef(new Set<string>());
  useEffect(() => {
    const came = entries.filter(({ enter, key }) => enter === 'incoming' && !told.current.has(key));
    for (const { key } of came) told.current.add(key);
    const last = came.at(-1);
    if (last === undefined) return;
    AccessibilityInfo.announceForAccessibility(
      came.length === 1
        ? t('messages:thread.announce', { name: authorName(last.message.author, t) })
        : t('messages:room.newMessages'),
    );
  }, [entries, t]);
}

function MemberRoom({
  vm,
  zone,
  stale,
  onBack,
  onRefresh,
  group,
}: {
  vm: RoomMember;
  zone: string;
  stale: boolean;
  onBack: (() => void) | null;
  onRefresh: () => void;
  group: GroupParts | undefined;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const layout = useBreakpoint();
  const theme = useTheme();
  const now = useNow();
  const inPane = useMessagePanes() !== null;
  const {
    room,
    entries,
    composer,
    attachments,
    newFrom,
    onQuote,
    onOpenAuthor,
    onRetry,
    onDiscard,
    onRemove,
    seal,
  } = vm;
  const notes = seal?.notes ?? NO_NOTES;
  const removing = seal?.removing ?? null;

  const menuAnchor = useRef<HostInstance | null>(null);
  const noAnchor = useRef<HostInstance | null>(null);
  const [bubbleRefs] = useState<BubbleRefs>(() => new Map());
  const [menuOpen, setMenuOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // The message whose menu was opened last: a menu that is closing keeps its rows.
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [bubbleMenuOpen, setBubbleMenuOpen] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);

  useAnnouncement(entries);
  useClipsEnd();
  const failed = useMemo(
    () => entries.flatMap(({ key, local }) => (local?.status === 'failed' ? [key] : [])),
    [entries],
  );
  useUnsentFelt(room.id, failed);

  const hasOlder = vm.older !== 'end';
  const rows = useMemo(
    () =>
      withNotes(
        roomRows(entries, newFrom, { t, locale, now, zone }, hasOlder),
        notes,
        (row) => (row.kind === 'bubble' ? row.entry.message.id : null),
        hasOlder,
        { t, locale, now, zone },
      ),
    [notes, entries, newFrom, hasOlder, t, locale, now, zone],
  );
  const openBubbleMenu = useCallback((key: string): void => {
    setMenuKey(key);
    setBubbleMenuOpen(true);
  }, []);
  const linksAllowed = room.send.can ? room.send.links : true;
  const ctx = useMemo<RoomBubbleCtx>(
    () => ({
      t,
      locale,
      now,
      zone,
      linksAllowed,
      standing: seal?.standing,
      links: attachments.links,
      onOpenMenu: openBubbleMenu,
      onQuote,
      onOpenAuthor,
      onRetry,
      onDiscard,
      onRemove,
      onBrokenLink: attachments.onBrokenLink,
      onSaveFile: attachments.onSaveFile,
      drawAttachment: ({ key, message: { attachment, own }, local, localAttachment }, name) =>
        attachment === null ? (
          <></>
        ) : (
          <MessageAttachment
            messageKey={key}
            attachment={attachment}
            local={localAttachment}
            isOwn={own}
            isSent={local === null}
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
      linksAllowed,
      seal?.standing,
      attachments,
      openBubbleMenu,
      onQuote,
      onOpenAuthor,
      onRetry,
      onDiscard,
      onRemove,
    ],
  );
  const renderBubble = useCallback(
    (entry: RoomEntry, showsAuthor: boolean): ReactElement => (
      <MessageBubble {...presentRoomMessage(entry, showsAuthor, ctx)} />
    ),
    [ctx],
  );

  const head = presentRoomHead(room, t);
  // Beside the list a room opens ready to type in where there is a desktop's keyboard.
  const fieldTakesFocus = inPane && hasFinePointer() && composer.closed === null;
  return (
    <>
      <Screen
        width={inPane ? 'full' : 'column'}
        scroll={false}
        appBar={{
          ...roomAppBarProps({
            head,
            fieldTakesFocus,
            onBack,
            onOpenMenu: () => {
              setMenuOpen(true);
            },
            t,
          }),
          actionRef: menuAnchor,
          besidePane: inPane,
        }}
        footer={
          <View style={{ borderTopWidth: rule.hairline, borderTopColor: theme.color.ruleSoft }}>
            <View style={FOOT_COLUMN}>
              <RoomComposerBar
                vm={vm}
                zone={zone}
                stale={stale}
                readyFor={fieldTakesFocus ? head.title : null}
                focusRequest={focusRequest}
                group={group}
              />
            </View>
          </View>
        }
        offline={stale}
        onRetry={onRefresh}
        testID="messages.thread-screen"
      >
        <AudienceStrip
          audience={vm.room.audience}
          recordHref={vm.recordHref}
          gutter={layout.gutter}
        />
        {/* The list runs the whole width of the pane, and each line of it keeps the gutter. */}
        <View style={[FILL, { marginHorizontal: -layout.gutter }]}>
          <RoomList
            vm={vm}
            rows={rows}
            renderBubble={renderBubble}
            bubbleRefs={bubbleRefs}
            gutter={layout.gutter}
            empty={
              // Nobody is told to write where nothing can be written.
              shutOf(vm) !== null ? (
                <></>
              ) : (
                <View style={[EMPTY, { paddingHorizontal: layout.gutter }]}>
                  <Text role="caption" tone="secondary" testID="messages.room-empty">
                    {t('messages:room.empty')}
                  </Text>
                </View>
              )
            }
          />
        </View>
      </Screen>
      <RoomMenu
        vm={vm}
        open={menuOpen}
        onClose={() => {
          setMenuOpen(false);
        }}
        anchor={menuAnchor}
        onAskLeave={
          vm.onHandOver ??
          (() => {
            setLeaveOpen(true);
          })
        }
        onAskDelete={() => {
          setDeleteOpen(true);
        }}
      />
      <RoomBubbleMenu
        vm={vm}
        entry={menuKey === null ? null : (entries.find(({ key }) => key === menuKey) ?? null)}
        open={bubbleMenuOpen}
        onClose={() => {
          setBubbleMenuOpen(false);
        }}
        anchor={(menuKey === null ? undefined : bubbleRefs.get(menuKey)) ?? noAnchor}
        onReply={(messageId) => {
          composer.onReply(messageId);
          setFocusRequest((count) => count + 1);
        }}
        onAskRemove={(messageId) => {
          setRemoveId(messageId);
          setRemoveOpen(true);
        }}
      />
      <DeleteConversationDialog
        open={deleteOpen}
        isGroup={true}
        onCancel={() => {
          setDeleteOpen(false);
        }}
        onConfirm={() => {
          setDeleteOpen(false);
          vm.onDelete?.();
        }}
      />
      <LeaveChatDialog
        open={leaveOpen}
        discussion={room.kind === 'discussion'}
        isLast={room.kind === 'group' && room.memberCount === 1}
        onCancel={() => {
          setLeaveOpen(false);
        }}
        onConfirm={() => {
          setLeaveOpen(false);
          vm.onLeave();
        }}
      />
      <RemoveMessageDialog
        open={removeOpen || removing !== null}
        inRoom={true}
        isSealed={seal !== undefined}
        onCancel={() => {
          setRemoveOpen(false);
          removing?.onClose();
        }}
        onConfirm={() => {
          setRemoveOpen(false);
          if (removing !== null) removing.onConfirm();
          else if (removeId !== null) vm.onRemove(removeId);
        }}
      />
      {seal?.details == null ? null : <DetailsLayer vm={seal.details} />}
      {seal == null ? null : <ReportDialog report={seal.report} />}
      <SafetyOverlays report={vm.report} block={vm.block} />
    </>
  );
}

/** A group or a discussion: as its member sees it, or as somebody does who is not in it. */
export function ReadyRoom({
  vm: { data, stale },
  onBack,
  group,
}: {
  vm: Shown;
  onBack: (() => void) | null;
  /** What only a private group draws; its screen alone has it. */
  group?: GroupParts | undefined;
}): JSX.Element | null {
  useThreadToast(data.toast);
  if (data.access === 'invited') {
    return group === undefined ? null : (
      <group.InvitedRoom vm={data} stale={stale} onBack={onBack} onRefresh={data.onRefresh} />
    );
  }
  return data.access === 'member' ? (
    <MemberRoom
      vm={data}
      zone={data.zone}
      stale={stale}
      onBack={onBack}
      onRefresh={data.onRefresh}
      group={group}
    />
  ) : (
    <OutsideRoom vm={data} stale={stale} onBack={onBack} onRefresh={data.onRefresh} />
  );
}
