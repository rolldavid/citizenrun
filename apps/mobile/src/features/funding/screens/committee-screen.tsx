import { assertNever, committeePageMeta, typeRoles } from '@citizenrun/shared';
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
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useCommitteePage } from '../components/committee-page-loader';
import { COMMITTEE_TEST_IDS } from '../components/funding-ids';
import { useFundingWords } from '../components/funding-words';
import { PageFailed, PageNotFound, PageOffline } from '../components/screen-states';
import type { CommitteeViewModel } from '../view-models/committee.types';
import { useCommitteeViewModel } from '../view-models/use-committee-view-model';

/** The groups of lines the page shows while it loads. */
const LOADING_GROUPS = 6;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const LOADING_GROUP: ViewStyle = { paddingVertical: space.x3 };

/** Out of a screen reader's way: the loading blocks after the first, which say nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * The screen's frame under its bar. The bar's words are the screen's heading until the committee
 * is known; then the committee's name is, and the bar's words stand as plain text.
 */
function Frame({
  plainTitle = false,
  offline = false,
  children,
}: {
  plainTitle?: boolean;
  offline?: boolean;
  children: ReactNode;
}): JSX.Element {
  const { t } = useFundingWords();
  const title = t('funding:ui.committee.title');
  return (
    <Screen
      width="page"
      offline={offline}
      appBar={{
        variant: 'screen',
        title: plainTitle ? null : title,
        onBack: () => {
          goBack('/');
        },
        ...(plainTitle
          ? {
              center: (
                <Text role="bodyStrong" numberOfLines={1} align="center">
                  {title}
                </Text>
              ),
            }
          : {}),
      }}
      testID={COMMITTEE_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The page while the committee loads: a block in the name's place, then six groups of lines. */
function CommitteeLoading(): JSX.Element {
  return (
    <Frame>
      <View style={PAGE}>
        <Skeleton shape="block" height={typeRoles.title.lineHeight} />
        <View {...QUIET}>
          {Array.from({ length: LOADING_GROUPS }, (_each, index) => (
            <View key={index}>
              {index === 0 ? null : <Rule variant="soft" />}
              <View style={LOADING_GROUP}>
                <Skeleton shape="line" lines={3} />
              </View>
            </View>
          ))}
        </View>
      </View>
    </Frame>
  );
}

function CommitteeStates({ vm }: { vm: CommitteeViewModel }): JSX.Element {
  // What draws the committee arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useCommitteePage());
  switch (shown.status) {
    case 'loading':
      return <CommitteeLoading />;
    case 'notFound':
      return (
        <Frame>
          <PageNotFound
            testID={COMMITTEE_TEST_IDS.notFound}
            actionTestID={COMMITTEE_TEST_IDS.notFoundAction}
          />
        </Frame>
      );
    case 'error':
      return (
        <Frame>
          <PageFailed
            code={shown.code}
            onRetry={shown.onRetry}
            retryTestID={COMMITTEE_TEST_IDS.screenRetry}
          />
        </Frame>
      );
    case 'offline':
      return (
        <Frame>
          <PageOffline onRetry={shown.onRetry} retryTestID={COMMITTEE_TEST_IDS.screenRetry} />
        </Frame>
      );
    case 'ready':
      return (
        <Frame plainTitle={true} offline={shown.vm.stale}>
          <shown.parts.CommitteePage vm={shown.vm} />
        </Frame>
      );
    default:
      return assertNever(shown);
  }
}

/** SCR-committees-id: a committee's page, all of its states one visit. */
export function CommitteeScreenView({ vm }: { vm: CommitteeViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <CommitteeStates vm={vm} />
    </ScreenVisit>
  );
}

export function CommitteeScreen(props: { fecId: string; focus: ItemFocus }): JSX.Element {
  const { t } = useFundingWords();
  const vm = useCommitteeViewModel(props);
  // The page's own title once the committee is known; the title's address is no part of it.
  const title =
    vm.status === 'ready'
      ? committeePageMeta(
          { name: vm.data.committee.name, path: `/committees/${props.fecId}` },
          t,
          '',
        ).title
      : t('common:documentTitle', { title: t('funding:ui.committee.title') });
  return (
    <>
      <head.Title>{title}</head.Title>
      <CommitteeScreenView vm={vm} />
    </>
  );
}
