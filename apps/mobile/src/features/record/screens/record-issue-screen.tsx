import { assertNever, recordPageMeta } from '@citizenrun/shared';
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

import { useRecordIssuePage } from '../components/record-issue-page-loader';
import { COLUMN, ISSUE_TEST_IDS, PART } from '../components/record-issue-parts';
import type { RequestedGroup } from '../components/record-issue-parts';
import { errorSentence, useRecordWords } from '../components/record-words';
import { recordIssueKey } from '../view-models/record-issue.build';
import type { RecordIssueViewModel } from '../view-models/record-issue.types';
import type { ItemFocus } from '../view-models/shared.types';
import { useRecordIssueViewModel } from '../view-models/use-record-issue-view-model';

const LOADING_ROWS = 3;

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const LOADING_PAGE: ViewStyle = {
  ...COLUMN,
  paddingTop: space.x4,
  paddingBottom: space.x12,
  gap: space.x4,
};

const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The screen's frame under its bar. */
function Frame({
  title,
  back,
  scroll = true,
  offline = false,
  onShare = null,
  children,
}: {
  title: string;
  back: string;
  scroll?: boolean;
  offline?: boolean;
  onShare?: (() => void) | null;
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
        title,
        onBack: () => {
          goBack(back);
        },
        ...(onShare === null
          ? {}
          : {
              action: {
                icon: 'share',
                label: t('common:ui.actions.share'),
                onPress: onShare,
                testID: ISSUE_TEST_IDS.share,
              },
            }),
      }}
      testID={ISSUE_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The screen while the topic loads: two line groups in the header's place, then three row skeletons. */
function RecordIssueLoading(): JSX.Element {
  const { t } = useRecordWords();
  return (
    <Frame title={t('record:ui.screen.title')} back="/">
      <View style={LOADING_PAGE} aria-busy={true}>
        <Skeleton shape="line" lines={2} />
        <View {...QUIET}>
          <Skeleton shape="line" lines={2} />
        </View>
        <View {...QUIET}>
          {Array.from({ length: LOADING_ROWS }, (_each, index) => (
            <View key={index} style={PART}>
              <Skeleton shape="plainRow" />
            </View>
          ))}
        </View>
      </View>
    </Frame>
  );
}

function RecordIssueStates({
  vm,
  requestedBody,
  requestedGroup,
}: {
  vm: RecordIssueViewModel;
  requestedBody: string | null;
  requestedGroup: RequestedGroup;
}): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.screen.title');
  // What draws the topic arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useRecordIssuePage());
  switch (shown.status) {
    case 'loading':
      return <RecordIssueLoading />;
    case 'notFound':
      return (
        <Frame title={title} back="/">
          <View style={STATE}>
            <EmptyState
              kind="empty"
              art="chair"
              title={t('record:ui.notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                testID: ISSUE_TEST_IDS.notFoundAction,
              }}
              testID={ISSUE_TEST_IDS.notFound}
            />
          </View>
        </Frame>
      );
    case 'error':
      return (
        <Frame title={title} back="/">
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              title={t('common:states.errorTitle')}
              body={errorSentence(shown.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: ISSUE_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'offline':
      return (
        <Frame title={title} back="/">
          <View style={STATE}>
            <EmptyState
              art="chair"
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: ISSUE_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready': {
      const { data, stale } = shown.vm;
      const { person, topic, section } = data;
      return (
        <Frame
          // Another topic, or another choice in the address, is another page with nothing kept.
          key={recordIssueKey(person.id, topic.issueId, requestedBody, requestedGroup, data.focus)}
          title={topic.topicName}
          back={person.recordHref}
          scroll={false}
          offline={stale}
          onShare={
            section.share === null
              ? null
              : () => {
                  section.share?.onShare(topic.votesHref);
                }
          }
        >
          <shown.parts.RecordIssuePage
            vm={shown.vm}
            requestedBody={requestedBody}
            requestedGroup={requestedGroup}
          />
        </Frame>
      );
    }
    default:
      return assertNever(shown);
  }
}

/** SCR-c-slug-record-issue: one topic's counts and recorded votes, all of its states one visit. */
export function RecordIssueScreenView({
  vm,
  requestedBody = null,
  requestedGroup = null,
}: {
  vm: RecordIssueViewModel;
  requestedBody?: string | null;
  requestedGroup?: RequestedGroup;
}): JSX.Element {
  return (
    <ScreenVisit>
      <RecordIssueStates vm={vm} requestedBody={requestedBody} requestedGroup={requestedGroup} />
    </ScreenVisit>
  );
}

type RecordIssueScreenProps = {
  slug: string;
  issueId: string;
  focus: ItemFocus;
  body: string | null;
  group: RequestedGroup;
};

export function useRecordIssueScreenModel(props: RecordIssueScreenProps): RecordIssueViewModel {
  // A temporary 404 can remount the page while the view-model survives.
  // Keep paging and office selection under one owner for the entire lookup.
  return useRecordIssueViewModel(props, 'screen');
}

export function RecordIssueScreen(props: RecordIssueScreenProps): JSX.Element {
  const { t } = useRecordWords();
  const vm = useRecordIssueScreenModel(props);
  const title =
    vm.status === 'ready'
      ? recordPageMeta({ name: vm.data.person.name, path: vm.data.person.href }, t, '').title
      : t('common:documentTitle', { title: t('record:ui.screen.title') });
  return (
    <>
      <head.Title>{title}</head.Title>
      <RecordIssueScreenView vm={vm} requestedBody={props.body} requestedGroup={props.group} />
    </>
  );
}
