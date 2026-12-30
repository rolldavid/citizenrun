import { assertNever } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useDailyLimit } from '@/lib/daily-limit';
import { goBack, navigateTo, signInHref, useScreenFocused } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { explorePathOf } from '@/lib/pending-action';
import { useStackedTabs } from '@/lib/stacked-tabs';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import type { AppBarProps } from '@/ui/shells/app-bar';

import { ExploreAppBarContext, useExploreAppBar } from '../components/explore-app-bar';
import { ExploreLoading } from '../components/explore-loading';
import { useExploreReady } from '../components/explore-ready-loader';
import { EXPLORE_TEST_IDS } from '../components/explore-test-ids';
import { errorSentence, useExploreT } from '../components/use-explore-t';
import { useSearchFieldFocus } from '../components/use-search-field-focus';
import { useServerView } from '../components/use-server-view';
import type { OfficeMapHandle } from '../map/office-map.types';
import type { ExploreViewModel } from '../view-models/explore.types';
import { useExploreViewModel } from '../view-models/use-explore-view-model';

export type ExploreScreenProps = { office?: string | null; view: 'map' | null };

const STATE: ViewStyle = { flex: 1, justifyContent: 'center' };

/** The day's reading was done before Explore had anything to show: an account goes on, or tomorrow does. */
function ExploreUsedUp(): JSX.Element {
  const { t } = useExploreT();
  const appBar = useExploreAppBar();
  const isVisitor = useDailyLimit()?.isVisitor ?? false;
  return (
    <Screen width="full" appBar={appBar} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
      <View style={STATE}>
        <EmptyState
          headingLevel={1}
          title={
            isVisitor
              ? t('common:ui.dailyLimit.visitorTitle')
              : t('common:ui.dailyLimit.accountTitle')
          }
          body={
            isVisitor
              ? t('common:ui.dailyLimit.visitorBody')
              : t('common:ui.dailyLimit.accountBody')
          }
          {...(isVisitor
            ? {
                action: {
                  label: t('common:ui.visitor.signUp'),
                  onPress: () => {
                    navigateTo(signInHref(explorePathOf(null)));
                  },
                  testID: EXPLORE_TEST_IDS.limitSignUp,
                },
              }
            : {})}
          testID={EXPLORE_TEST_IDS.limit}
        />
      </View>
    </Screen>
  );
}

/** SCR-explore: every state of the screen, drawn from its view-model. */
export function ExploreScreenView({
  vm,
  mapRef,
}: {
  vm: ExploreViewModel;
  mapRef?: RefObject<OfficeMapHandle | null>;
}): JSX.Element {
  const { t } = useExploreT();
  const appBar = useExploreAppBar();
  const ownMapRef = useRef<OfficeMapHandle | null>(null);
  const screenFocused = useScreenFocused();
  // What draws a ready Explore arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useExploreReady());
  useServerView(shown.status !== 'loading');
  // A request for the search field waits for the field, which comes with the ready screen.
  const fieldFocus = useSearchFieldFocus(
    shown.status === 'ready' ? shown.vm.data.search.focusSeq : 0,
  );

  switch (shown.status) {
    case 'loading':
      return <ExploreLoading />;
    case 'error':
      if (shown.code === 'daily_limit_reached') return <ExploreUsedUp />;
      return (
        <Screen width="full" appBar={appBar} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(shown.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: EXPLORE_TEST_IDS.retry,
              }}
            />
          </View>
        </Screen>
      );
    case 'offline':
      return (
        <Screen width="full" appBar={appBar} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
          <View style={STATE}>
            <EmptyState
              art="chair"
              headingLevel={1}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: EXPLORE_TEST_IDS.retry,
              }}
            />
          </View>
        </Screen>
      );
    case 'ready':
      return (
        <shown.parts.ExploreReady
          vm={shown.vm}
          mapRef={mapRef ?? ownMapRef}
          screenFocused={screenFocused}
          fieldFocus={fieldFocus}
        />
      );
    default:
      return assertNever(shown);
  }
}

/** SCR-explore: the route's screen. */
export function ExploreScreen({ view, office = null }: ExploreScreenProps): JSX.Element {
  const { t } = useExploreT();
  const mapRef = useRef<OfficeMapHandle | null>(null);
  const vm = useExploreViewModel({ view, office, mapRef });
  // The address lets go of the office once its place is closed; the way back to its page stays.
  const [opened] = useState(office);
  const stacked = useStackedTabs();
  const appBar: AppBarProps | null =
    stacked && opened !== null
      ? {
          variant: 'screen',
          title: null,
          onBack: () => {
            goBack(`/office/${opened}`);
          },
        }
      : null;
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('explore:documentTitle') })}</head.Title>
      <ExploreAppBarContext value={appBar}>
        <ExploreScreenView vm={vm} mapRef={mapRef} />
      </ExploreAppBarContext>
    </>
  );
}
