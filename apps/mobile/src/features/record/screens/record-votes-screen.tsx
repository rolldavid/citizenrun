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

import { useRecordVotesPage } from '../components/record-votes-page-loader';
import { VOTES_TEST_IDS, COLUMN } from '../components/record-votes-parts';
import { errorSentence, useRecordWords } from '../components/record-words';
import type { RecordVotesViewModel } from '../view-models/record-votes.types';
import { useRecordVotes } from '../view-models/use-record-votes';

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
        title: t('record:ui.allVotes.title'),
        onBack: () => {
          goBack(back);
        },
      }}
      testID={VOTES_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The screen while the list loads: one line in the person's place, then three votes' lines. */
function RecordVotesLoading(): JSX.Element {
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

function RecordVotesStates({ vm }: { vm: RecordVotesViewModel }): JSX.Element {
  const { t } = useRecordWords();
  // What draws the list arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useRecordVotesPage());
  switch (shown.status) {
    case 'loading':
      return <RecordVotesLoading />;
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
                testID: VOTES_TEST_IDS.notFoundAction,
              }}
              testID={VOTES_TEST_IDS.notFound}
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
                testID: VOTES_TEST_IDS.screenRetry,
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
                testID: VOTES_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready':
      return (
        <Frame
          // A list from another vote is another page, read from its top.
          key={shown.vm.data.fromVote}
          back={shown.vm.data.person.recordHref}
          scroll={false}
          offline={shown.vm.stale}
        >
          <shown.parts.RecordVotesPage vm={shown.vm} />
        </Frame>
      );
    default:
      return assertNever(shown);
  }
}

/** SCR-c-slug-record-votes: all of a person's votes on a page of their own, one visit. */
export function RecordVotesScreenView({ vm }: { vm: RecordVotesViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <RecordVotesStates vm={vm} />
    </ScreenVisit>
  );
}

export function RecordVotesScreen(props: { slug: string; vote: string | null }): JSX.Element {
  const { t } = useRecordWords();
  const vm = useRecordVotes(props);
  // The page's own title once the person is known.
  const title =
    vm.status === 'ready'
      ? t('record:ui.allVotes.pageTitle', { name: vm.data.person.name })
      : t('record:ui.allVotes.title');
  return (
    <>
      <head.Title>{t('common:documentTitle', { title })}</head.Title>
      <RecordVotesScreenView vm={vm} />
    </>
  );
}
