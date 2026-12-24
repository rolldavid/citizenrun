import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

import { useRecordActionsPage } from '../components/record-actions-page-loader';
import { ACTIONS_TEST_IDS, COLUMN } from '../components/record-actions-parts';
import { errorSentence, useRecordWords } from '../components/record-words';
import type { RecordActionsViewModel } from '../view-models/record-actions.types';
import { useRecordActions } from '../view-models/use-record-actions';

const LOADING_ROWS = 3;

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const LOADING_PAGE: ViewStyle = {
  ...COLUMN,
  paddingTop: space.x4,
  paddingBottom: space.x12,
  gap: space.x4,
};
const LOADING_GROUPS: ViewStyle = { gap: space.x4 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The screen's frame under its bar. The bar's title is the screen's heading in every state. */
function Frame({
  back,
  scroll = true,
  offline = false,
  children,
}: {
  /** Where back leads on a direct load. */
  back: string;
  scroll?: boolean;
  offline?: boolean;
  children: ReactNode;
}): JSX.Element {
  const { t } = useRecordWords();
  return (
    <Screen
      width="page"
      scroll={scroll}
      offline={offline}
      appBar={{
        variant: 'screen',
        title: t('record:ui.executive.title'),
        onBack: () => {
          goBack(back);
        },
      }}
      testID={ACTIONS_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The screen while the list loads: one line in the person's place, then three groups of lines. */
function RecordActionsLoading(): JSX.Element {
  return (
    <Frame back="/">
      <View style={LOADING_PAGE} aria-busy={true}>
        <Skeleton shape="line" />
        <View {...QUIET} style={LOADING_GROUPS}>
          {Array.from({ length: LOADING_ROWS }, (_each, index) => (
            <Skeleton key={index} shape="line" lines={3} />
          ))}
        </View>
      </View>
    </Frame>
  );
}

function RecordActionsStates({ vm }: { vm: RecordActionsViewModel }): JSX.Element {
  const { t } = useRecordWords();
  // What draws the list arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useRecordActionsPage());
  switch (shown.status) {
    case 'loading':
      return <RecordActionsLoading />;
    case 'notFound':
      return (
        <Frame back="/">
          <View style={STATE}>
            <EmptyState
              kind="empty"
              art="chair"
              title={t('record:ui.notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                testID: ACTIONS_TEST_IDS.notFoundAction,
              }}
              testID={ACTIONS_TEST_IDS.notFound}
            />
          </View>
        </Frame>
      );
    case 'error':
      return (
        <Frame back="/">
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              title={t('common:states.errorTitle')}
              body={errorSentence(shown.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: ACTIONS_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'offline':
      return (
        <Frame back="/">
          <View style={STATE}>
            <EmptyState
              art="chair"
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: ACTIONS_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready':
      return (
        <Frame back={shown.vm.data.person.recordHref} scroll={false} offline={shown.vm.stale}>
          <shown.parts.RecordActionsPage vm={shown.vm} />
        </Frame>
      );
    default:
      return assertNever(shown);
  }
}

/** SCR-c-slug-record-actions: a person's executive actions on a page of their own, one visit. */
export function RecordActionsScreenView({ vm }: { vm: RecordActionsViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <RecordActionsStates vm={vm} />
    </ScreenVisit>
  );
}

export function RecordActionsScreen(props: { slug: string; issueId: string | null }): JSX.Element {
  const { t } = useRecordWords();
  const vm = useRecordActions(props);
  // The page's own title once the person is known.
  const title =
    vm.status === 'ready'
      ? t('record:ui.actions.title', { name: vm.data.person.name })
      : t('record:ui.executive.title');
  return (
    <>
      <head.Title>{t('common:documentTitle', { title })}</head.Title>
      <RecordActionsScreenView vm={vm} />
    </>
  );
}
