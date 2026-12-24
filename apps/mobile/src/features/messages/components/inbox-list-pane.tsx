import { assertNever } from '@citizenrun/shared';
import { useEffect, useMemo, useRef } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { NudgeSlot } from '@/features/nudges';
import { goBack, replaceWith } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { Banner } from '@/ui/components/banner';
import { ConversationRow } from '@/ui/components/conversation-row';
import { EmptyState } from '@/ui/components/empty-state';
import { IconButton } from '@/ui/components/icon-button';
import { List } from '@/ui/components/list';
import { Notice } from '@/ui/components/notice';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Tabs } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useShell } from '@/ui/shells/app-shell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { ConversationEntry, InboxReady, InboxViewModel } from '../view-models/inbox.types';

import { errorSentence, useInboxT } from './inbox-t';
import { PickerSheet } from './picker-sheet';
import { presentConversationRow } from './present-conversation-row';
import type { PresentCtx } from './present-conversation-row';

type Box = 'inbox' | 'requests';

export type InboxListPaneProps = {
  vm: InboxViewModel;
  /** The box the tabs show: a state with no data still says which one it is. */
  box: Box;
  /** 'screen': the whole screen, under its own bar. 'pane': the list beside the open thread. */
  variant: 'screen' | 'pane';
};

/** Where each box is, for the tabs of a state that carries no data. */
const INBOX_HREF = '/messages';
const REQUESTS_HREF = '/messages/requests';
/** Where Back leads when Messages was opened by its address. */
const HOME = '/';

/** The rows the loading screen stands in for. */
const WAITING = [0, 1, 2, 3, 4, 5] as const;

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The pane is narrow, so its rows stand closer to its edges than a screen's.
const PANE_GUTTER = space.x4;
const PANE_HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
  minHeight: size.target,
  marginTop: space.x6,
  // The words start where the words of a row card do.
  paddingLeft: PANE_GUTTER + space.x2,
  paddingRight: PANE_GUTTER,
};
const TABS: ViewStyle = { paddingTop: space.x2 };
const NOTE: ViewStyle = { paddingTop: space.x3 };
// The rows start a step under the tabs, inside the list, so the first row's shadow is drawn whole.
const HEAD: ViewStyle = { paddingTop: space.x3 };
const UNDER_BANNER: ViewStyle = { paddingBottom: space.x3 };
// The nudge is a row card over the first conversation, the row gap between them. The gap stands
// only between what is drawn, so the stack keeps no height while there is no nudge.
const OVER_ROWS: ViewStyle = { gap: space.x2 };
const WAITING_ROWS: ViewStyle = { paddingTop: space.x3, gap: space.x2 };
const STATE: ViewStyle = { paddingTop: space.x4 };
const STALE: ViewStyle = { paddingTop: space.x2 };
const END_ROOM: ViewStyle = { height: space.x6 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

function keyOf(entry: ConversationEntry): string {
  return entry.conversation.id;
}

/** The two boxes as tabs. Choosing one replaces the route, so Back never walks between boxes. */
function BoxTabs({
  box,
  requests,
  inboxHref,
  requestsHref,
}: {
  box: Box;
  /** The requests waiting; none while the count is not known. */
  requests: number;
  inboxHref: string;
  requestsHref: string;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <Tabs
      tabs={[
        { id: 'inbox', label: t('messages:tabs.inbox') },
        { id: 'requests', label: t('messages:tabs.requests'), count: requests },
      ]}
      active={box}
      onChange={(id) => {
        replaceWith(id === 'inbox' ? inboxHref : requestsHref);
      }}
      label={t('messages:tabs.label')}
      testID="messages.tabs"
      partTestIDs={{ requests: 'messages.requests-tab' }}
    />
  );
}

type ReadyProps = {
  data: InboxReady;
  box: Box;
  variant: InboxListPaneProps['variant'];
  refreshing: boolean;
  stale: boolean;
};

/** The ready box: the tabs, the note of Requests, and the conversations in one list. */
function ReadyBox({ data, box, variant, refreshing, stale }: ReadyProps): JSX.Element {
  const { t, locale } = useInboxT();
  const layout = useBreakpoint();
  const shell = useShell();
  const now = useNow();
  const { conversations, dmsOpen, selectedId } = data;
  const pane = variant === 'pane';

  const ctx = useMemo<PresentCtx>(() => ({ locale, now }), [locale, now]);
  // A screen stands inside its column's gutter and a pane has none of its own. The list runs the
  // whole width either way, so a row card's shadow is not cut at its edge, and each cell keeps the
  // gutter itself.
  const pad: ViewStyle = pane ? { paddingHorizontal: PANE_GUTTER } : {};
  const bleed: ViewStyle = pane ? {} : { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: pane ? PANE_GUTTER : layout.gutter };

  // Messages are paused. One banner stands on a screen: the shell's comes first.
  const paused = !dmsOpen.enabled && shell.banner === null;
  const top = (
    <View style={HEAD}>
      {paused ? (
        <View style={UNDER_BANNER}>
          <Banner
            kind="info"
            text={dmsOpen.message ?? t('errors:dms_paused')}
            testID="messages.paused"
          />
        </View>
      ) : null}
      {box === 'inbox' ? (
        <View style={[cell, OVER_ROWS]}>
          <NudgeSlot slot="messages_inbox" eligible={true} />
          {/* Stands for the first row: it takes no room, and the gap falls between the nudge and it. */}
          <View />
        </View>
      ) : null}
    </View>
  );

  const none: ReactElement =
    box === 'inbox' ? (
      <EmptyState
        art={pane ? 'none' : 'chair'}
        title={t('messages:empty.title')}
        body={t('messages:empty.body')}
        // Beside the list, the pane that waits for a conversation holds the button.
        {...(dmsOpen.enabled && !pane
          ? {
              action: {
                label: t('messages:new'),
                onPress: data.onNewMessage,
                variant: 'primary' as const,
                testID: 'messages.empty-new',
              },
            }
          : {})}
      />
    ) : (
      <EmptyState
        art="none"
        title={t('messages:requests.emptyTitle')}
        body={t('messages:requests.emptyBody')}
      />
    );
  const ended = conversations.items.length === 0 && conversations.status === 'end';

  return (
    <View style={FILL}>
      {pane && stale ? (
        <View style={[STALE, pad]}>
          <Notice
            kind="info"
            text={t('common:ui.offline')}
            action={{
              label: t('common:ui.retry'),
              onPress: data.onRefresh,
              testID: 'messages.offline-retry',
            }}
          />
        </View>
      ) : null}
      <View style={[TABS, pad]}>
        <BoxTabs
          box={box}
          requests={data.counts.requests}
          inboxHref={data.inboxHref}
          requestsHref={data.requestsHref}
        />
      </View>
      {box === 'requests' ? (
        <View style={[NOTE, pad]}>
          <Text role="caption" tone="secondary" testID="messages.requests-note">
            {t('messages:requests.note')}
          </Text>
        </View>
      ) : null}
      <View style={[FILL, bleed]}>
        <List<ConversationEntry>
          items={conversations.items}
          renderItem={(entry) => (
            <View style={cell}>
              <ConversationRow {...presentConversationRow(entry, t, ctx, selectedId)} />
            </View>
          )}
          keyOf={keyOf}
          separator="soft"
          loadingShape="row"
          // The list draws its empty state only while it is ready: a list that ended with nothing is that.
          status={ended ? 'ready' : conversations.status}
          header={top}
          empty={
            <View>
              {top}
              <View style={cell}>{none}</View>
            </View>
          }
          end={<View style={END_ROOM} />}
          onEndReached={conversations.onEndReached}
          onRetryMore={conversations.onRetryMore}
          onRefresh={data.onRefresh}
          refreshing={refreshing}
          restoreKey={box === 'inbox' ? '/messages#inbox' : '/messages/requests#requests'}
          testID={box === 'inbox' ? 'messages.inbox' : 'messages.requests'}
        />
      </View>
      <PickerSheet picker={data.picker} />
    </View>
  );
}

/** A state with no data: the tabs still say which box it is, with no counts. */
function NoData({
  vm,
  box,
  variant,
}: {
  vm: Exclude<InboxViewModel, { status: 'ready' }>;
  box: Box;
  variant: InboxListPaneProps['variant'];
}): JSX.Element {
  const { t } = useInboxT();
  const pad: ViewStyle = variant === 'pane' ? { paddingHorizontal: PANE_GUTTER } : {};
  const art = variant === 'pane' ? 'none' : 'chair';

  const content = (): JSX.Element => {
    switch (vm.status) {
      case 'loading':
        return (
          <View style={WAITING_ROWS}>
            {WAITING.map((row) => (
              <View key={row} {...(row === 0 ? {} : QUIET)}>
                <Skeleton shape="row" />
              </View>
            ))}
          </View>
        );
      case 'error':
        return (
          <View style={STATE}>
            <EmptyState
              kind="error"
              art={art}
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: 'messages.retry',
              }}
            />
          </View>
        );
      case 'offline':
        return (
          <View style={STATE}>
            <EmptyState
              art={art}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: 'messages.retry',
              }}
            />
          </View>
        );
      default:
        return assertNever(vm);
    }
  };

  return (
    <View style={pad}>
      <View style={TABS}>
        <BoxTabs box={box} requests={0} inboxHref={INBOX_HREF} requestsHref={REQUESTS_HREF} />
      </View>
      {content()}
    </View>
  );
}

/** The head of the list pane: the title at its start and New message at its end. */
function PaneHead({ onNewMessage }: { onNewMessage: (() => void) | null }): JSX.Element {
  const { t } = useInboxT();
  const title = useRef<TextInstance>(null);
  useFocusOnMount(title);
  return (
    <View style={PANE_HEAD}>
      <Text ref={title} role="heading" heading={1} numberOfLines={1}>
        {t('messages:title')}
      </Text>
      {onNewMessage === null ? null : (
        <IconButton
          icon="edit"
          variant="framed"
          label={t('messages:new')}
          onPress={onNewMessage}
          testID="messages.new"
        />
      )}
    </View>
  );
}

/**
 * The inbox or Requests: the bar, the two boxes as tabs and the conversations of the one showing,
 * in every state. By itself it is the whole screen. Beside an open thread it is the list pane: a
 * head with no way back over the same content, and no screen of its own, so the page keeps the one
 * main landmark of the screen at its right.
 */
export function InboxListPane({ vm, box, variant }: InboxListPaneProps): JSX.Element {
  const { t } = useInboxT();
  const ready = vm.status === 'ready' ? vm : null;

  // A refusal reaches the screen as a toast: each new one is shown once.
  const toast = ready?.data.toast ?? null;
  const seq = toast?.seq ?? null;
  const refusal = toast === null ? null : errorSentence(toast.code, t);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (seq === null || refusal === null || shown.current === seq) {
      return;
    }
    shown.current = seq;
    showToast({ kind: 'error', text: refusal });
  }, [seq, refusal]);

  // No new message while messages are paused.
  const onNewMessage =
    ready !== null && ready.data.dmsOpen.enabled ? ready.data.onNewMessage : null;

  const content =
    vm.status === 'ready' ? (
      <ReadyBox
        data={vm.data}
        box={box}
        variant={variant}
        refreshing={vm.refreshing}
        stale={vm.stale}
      />
    ) : (
      <NoData vm={vm} box={box} variant={variant} />
    );

  if (variant === 'pane') {
    return (
      <View style={FILL}>
        <PaneHead onNewMessage={onNewMessage} />
        {content}
      </View>
    );
  }
  const appBar: AppBarProps = {
    variant: 'screen',
    title: t('messages:title'),
    onBack: () => {
      goBack(HOME);
    },
    action:
      onNewMessage === null
        ? null
        : {
            icon: 'edit',
            label: t('messages:new'),
            onPress: onNewMessage,
            testID: 'messages.new',
          },
  };
  return (
    <Screen
      width="column"
      appBar={appBar}
      // The list scrolls itself.
      scroll={ready === null}
      offline={ready !== null && ready.stale}
      {...(ready === null ? {} : { onRetry: ready.data.onRefresh })}
      testID="messages.inbox-screen"
    >
      {content}
    </Screen>
  );
}
