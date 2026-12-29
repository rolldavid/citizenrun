import { assertNever } from '@citizenrun/shared';
import { useContext, useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { dismissTo, goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import type { DrawnState } from '@/lib/on-demand';
import { EmptyState } from '@/ui/components/empty-state';
import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { size, space } from '@/ui/tokens';

import { CHATS_PATH } from '../view-models/chat-paths';
import type { InboxViewModel } from '../view-models/inbox.types';
import { useKeptFilter } from '../view-models/kept-filter';
import { NewChatContext } from '../view-models/new-chat-start';

import { ChatFilters, PANE_GUTTER, TABS } from './chat-filters';
import type { Box } from './chat-filters';
import { useInboxReady } from './ready-parts';
import { errorSentence, useInboxT } from './inbox-t';

export type InboxListPaneProps = {
  vm: InboxViewModel;
  /** Which list it is: a state with no data still says so. */
  box: Box;
  /** 'screen': the whole screen, under its own bar. 'pane': the list beside the open thread. */
  variant: 'screen' | 'pane';
};

/** The rows the loading screen stands in for. */
const WAITING = [0, 1, 2, 3, 4, 5] as const;

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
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
// The way back stands where a row card starts, and the title after it.
const PANE_HEAD_BACK: ViewStyle = { ...PANE_HEAD, gap: space.x1, paddingLeft: space.x1 };
const PANE_TITLE: ViewStyle = { flex: 1, minWidth: 0 };
const WAITING_ROWS: ViewStyle = { paddingTop: space.x3, gap: space.x2 };
const STATE: ViewStyle = { paddingTop: space.x4 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** A state with no data: the filters stand and can be chosen already. */
function NoData({
  vm,
  box,
  variant,
}: {
  vm: Exclude<DrawnState<InboxViewModel, unknown>, { status: 'ready' }>;
  box: Box;
  variant: InboxListPaneProps['variant'];
}): JSX.Element {
  const { t } = useInboxT();
  const [filter, setFilter] = useKeptFilter();
  const pad: ViewStyle = variant === 'pane' ? { paddingHorizontal: PANE_GUTTER } : {};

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
              art="none"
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
              art="none"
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
      {box === 'inbox' ? (
        <View style={TABS}>
          <ChatFilters filter={filter} onFilter={setFilter} />
        </View>
      ) : null}
      {content()}
    </View>
  );
}

/** The head of the list pane: the title at its start and New chat at its end. */
function PaneHead({ box, onNewChat }: { box: Box; onNewChat: (() => void) | null }): JSX.Element {
  const { t } = useInboxT();
  const title = useRef<TextInstance>(null);
  useFocusOnMount(title);
  const isInbox = box === 'inbox';
  return (
    <View style={isInbox ? PANE_HEAD : PANE_HEAD_BACK}>
      {isInbox ? null : (
        <IconButton
          icon="back"
          label={t('common:ui.nav.back')}
          onPress={() => {
            dismissTo(CHATS_PATH);
          }}
          testID="messages.requests-back"
        />
      )}
      <View style={PANE_TITLE}>
        <Text ref={title} role="heading" heading={1} numberOfLines={1}>
          {isInbox ? t('messages:title') : t('messages:requests')}
        </Text>
      </View>
      {isInbox && onNewChat !== null ? (
        <Button
          variant="primary"
          size="sm"
          label={t('messages:new')}
          onPress={onNewChat}
          testID="messages.new"
        />
      ) : null}
    </View>
  );
}

/**
 * The inbox or Requests, in every state: the bar, the filters of the inbox, and the list. By itself
 * it is the whole screen. Beside an open chat it is the list pane: a head over the same content, and
 * no screen of its own, so the page keeps the one main landmark of the screen at its right. The
 * inbox is a place of the menu and has no way back; Requests leads back to it.
 */
export function InboxListPane({ vm, box, variant }: InboxListPaneProps): JSX.Element {
  const { t } = useInboxT();
  const isInbox = box === 'inbox';
  // What draws the conversations arrives on demand: the loading rows keep their place until then.
  const drawn = drawnState(vm, useInboxReady());
  const ready = drawn.status === 'ready' ? drawn.vm : null;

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

  const startNewChat = useContext(NewChatContext);
  const onNewChat =
    startNewChat === null
      ? null
      : () => {
          startNewChat();
        };

  const content =
    drawn.status === 'ready' ? (
      <drawn.parts.ReadyBox
        data={drawn.vm.data}
        box={box}
        variant={variant}
        refreshing={drawn.vm.refreshing}
        stale={drawn.vm.stale}
      />
    ) : (
      <NoData vm={drawn} box={box} variant={variant} />
    );

  if (variant === 'pane') {
    return (
      <View style={FILL}>
        <PaneHead box={box} onNewChat={onNewChat} />
        {content}
      </View>
    );
  }
  const appBar: AppBarProps = {
    variant: 'screen',
    title: isInbox ? t('messages:title') : t('messages:requests'),
    onBack: isInbox
      ? null
      : () => {
          goBack(CHATS_PATH);
        },
    action:
      isInbox && onNewChat !== null
        ? { icon: 'edit', label: t('messages:new'), onPress: onNewChat, testID: 'messages.new' }
        : null,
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
