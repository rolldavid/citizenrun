import { assertNever } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { CHATS_PATH, CHAT_REQUESTS_PATH } from '@/lib/chat-paths';
import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import type { DrawnState } from '@/lib/on-demand';
import { EmptyState } from '@/ui/components/empty-state';
import { IconButton } from '@/ui/components/icon-button';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { size, space } from '@/ui/tokens';

import type { InboxViewModel } from '../view-models/inbox.types';

import { useInboxReady } from './inbox-ready-loader';
import { errorSentence, useInboxT } from './inbox-t';
import { BoxTabs, PANE_GUTTER, TABS } from './inbox-tabs';
import type { Box } from './inbox-tabs';

export type InboxListPaneProps = {
  vm: InboxViewModel;
  /** The box the tabs show: a state with no data still says which one it is. */
  box: Box;
  /** 'screen': the whole screen, under its own bar. 'pane': the list beside the open thread. */
  variant: 'screen' | 'pane';
};

/** Where each box is, for the tabs of a state that carries no data. */
const INBOX_HREF = CHATS_PATH;
const REQUESTS_HREF = CHAT_REQUESTS_PATH;
/** Where Back leads when Messages was opened by its address. */
const HOME = '/';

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
const WAITING_ROWS: ViewStyle = { paddingTop: space.x3, gap: space.x2 };
const STATE: ViewStyle = { paddingTop: space.x4 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** A state with no data: the tabs still say which box it is, with no counts. */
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

  // No new message while messages are paused.
  const onNewMessage =
    ready !== null && ready.data.dmsOpen.enabled ? ready.data.onNewMessage : null;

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
