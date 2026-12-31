import { assertNever } from '@citizenrun/shared';
import { useContext, useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { drawnState } from '@/lib/on-demand';
import type { DrawnState } from '@/lib/on-demand';
import { EmptyState } from '@/ui/components/empty-state';
import { Button } from '@/ui/components/button';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { size, space } from '@/ui/tokens';

import type { InboxViewModel } from '../view-models/inbox.types';
import { useKeptFilter } from '../view-models/kept-filter';
import { NewChatContext } from '../view-models/new-chat-start';

import { ChatFilters, PANE_GUTTER, TABS } from './chat-filters';
import { useInboxParts } from './ready-parts';
import { errorSentence, useInboxT } from './inbox-t';

export type InboxListPaneProps = {
  vm: InboxViewModel;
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
  variant,
}: {
  vm: Exclude<DrawnState<InboxViewModel, unknown>, { status: 'ready' }>;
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
      <View style={TABS}>
        <ChatFilters filter={filter} onFilter={setFilter} />
      </View>
      {content()}
    </View>
  );
}

/** The head of the list pane: the title at its start and New chat at its end. */
function PaneHead({ onNewChat }: { onNewChat: (() => void) | null }): JSX.Element {
  const { t } = useInboxT();
  const title = useRef<TextInstance>(null);
  useFocusOnMount(title);
  return (
    <View style={PANE_HEAD}>
      <View style={PANE_TITLE}>
        <Text ref={title} role="heading" heading={1} numberOfLines={1}>
          {t('messages:title')}
        </Text>
      </View>
      {onNewChat === null ? null : (
        <Button
          variant="primary"
          size="sm"
          label={t('messages:new')}
          onPress={onNewChat}
          testID="messages.new"
        />
      )}
    </View>
  );
}

/**
 * The inbox in every state: the bar, the filters, and the list. By itself it is the whole screen.
 * Beside an open chat it is the list pane: a head over the same content, and no screen of its own, so
 * the page keeps the one main landmark of the screen at its right. It is a place of the menu and has
 * no way back.
 */
export function InboxListPane({ vm, variant }: InboxListPaneProps): JSX.Element {
  const { t } = useInboxT();
  // What draws the conversations arrives on demand: the loading rows keep their place until then.
  const drawn = drawnState(vm, useInboxParts());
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
        variant={variant}
        refreshing={drawn.vm.refreshing}
        stale={drawn.vm.stale}
      />
    ) : (
      <NoData vm={drawn} variant={variant} />
    );

  if (variant === 'pane') {
    return (
      <View style={FILL}>
        <PaneHead onNewChat={onNewChat} />
        {content}
      </View>
    );
  }
  const appBar: AppBarProps = {
    variant: 'screen',
    title: t('messages:title'),
    onBack: null,
    action:
      onNewChat !== null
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
