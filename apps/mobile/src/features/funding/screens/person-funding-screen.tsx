import { assertNever, recordPageMeta } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ItemFocus } from '@/features/record';
import { goBack } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { Rule } from '@/ui/components/rule';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

import { FUNDING_TEST_IDS } from '../components/funding-ids';
import { FundingLoading } from '../components/funding-section-loading';
import { useFundingWords } from '../components/funding-words';
import { usePersonFundingPage } from '../components/person-funding-page-loader';
import { PageFailed, PageNotFound, PageOffline } from '../components/screen-states';
import type { PersonFundingViewModel } from '../view-models/person-funding.types';
import { usePersonFundingViewModel } from '../view-models/use-person-funding-view-model';

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const RULE: ViewStyle = { paddingVertical: space.x4 };

/** Out of a screen reader's way: the rule of a page that is still loading. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The screen's frame under its bar. The bar's title is the screen's heading in every state. */
function Frame({
  back,
  offline = false,
  children,
}: {
  /** Where back leads on a direct load. */
  back: string;
  offline?: boolean;
  children: ReactNode;
}): JSX.Element {
  const { t } = useFundingWords();
  return (
    <Screen
      width="page"
      offline={offline}
      appBar={{
        variant: 'screen',
        title: t('funding:ui.screen.title'),
        onBack: () => {
          goBack(back);
        },
      }}
      testID={FUNDING_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The screen while the person loads: a row in the person's place, then the section's own loading. */
function PersonFundingLoading(): JSX.Element {
  return (
    <Frame back="/">
      <View style={PAGE}>
        <Skeleton shape="row" />
        <View {...QUIET} style={RULE}>
          <Rule variant="strong" />
        </View>
        <FundingLoading />
      </View>
    </Frame>
  );
}

function PersonFundingStates({ vm }: { vm: PersonFundingViewModel }): JSX.Element {
  // What draws the person arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, usePersonFundingPage());
  switch (shown.status) {
    case 'loading':
      return <PersonFundingLoading />;
    case 'notFound':
      return (
        <Frame back="/">
          <PageNotFound
            testID={FUNDING_TEST_IDS.notFound}
            actionTestID={FUNDING_TEST_IDS.notFoundAction}
          />
        </Frame>
      );
    case 'error':
      return (
        <Frame back="/">
          <PageFailed
            code={shown.code}
            onRetry={shown.onRetry}
            retryTestID={FUNDING_TEST_IDS.screenRetry}
          />
        </Frame>
      );
    case 'offline':
      return (
        <Frame back="/">
          <PageOffline onRetry={shown.onRetry} retryTestID={FUNDING_TEST_IDS.screenRetry} />
        </Frame>
      );
    case 'ready':
      return (
        <Frame back={shown.vm.data.person.href} offline={shown.vm.stale}>
          <shown.parts.PersonFundingPage vm={shown.vm} />
        </Frame>
      );
    default:
      return assertNever(shown);
  }
}

/** SCR-c-slug-funding: a person's Funding on a screen of its own, all of its states one visit. */
export function PersonFundingScreenView({ vm }: { vm: PersonFundingViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <PersonFundingStates vm={vm} />
    </ScreenVisit>
  );
}

export function PersonFundingScreen(props: {
  slug: string;
  focus: ItemFocus;
  cycle: number | null;
  committees: readonly string[] | null;
}): JSX.Element {
  const { t } = useFundingWords();
  const vm = usePersonFundingViewModel(props);
  // The page's own title once the person is known; the title's address is no part of it.
  const title =
    vm.status === 'ready'
      ? recordPageMeta({ name: vm.data.person.name, path: vm.data.person.href }, t, '').title
      : t('common:documentTitle', { title: t('funding:ui.screen.title') });
  return (
    <>
      <head.Title>{title}</head.Title>
      <PersonFundingScreenView vm={vm} />
    </>
  );
}
