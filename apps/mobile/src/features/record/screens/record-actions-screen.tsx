import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { GroupCard } from '@/ui/components/group-card';
import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { presentExecActionRow } from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { size, space } from '@/ui/tokens';

import { ExecActionRow } from '../components/exec-action-row';
import { ReportSheetHost, errorSentence, useRecordWords } from '../components/report-sheet-host';
import type { RecordActionsViewModel } from '../view-models/record-actions.types';
import { useRecordActions } from '../view-models/use-record-actions';

type ReadyActions = Extract<RecordActionsViewModel, { status: 'ready' }>;

/** The ids of SCR-c-slug-record-actions. A row adds its place from 0 after a hyphen. */
const ACTIONS_TEST_IDS = {
  screen: 'actions.screen',
  screenRetry: 'actions.retry',
  list: 'actions.list',
  person: 'actions.person',
  row: 'actions.row',
  empty: 'actions.empty',
  newerLines: 'actions.newer-lines',
  notFound: 'actions.not-found',
  notFoundAction: 'actions.not-found-action',
} as const;

/** The report sheet has one id on every screen that draws it. */
const REPORT_SHEET_TEST_ID = 'record.report-sheet';

const LOADING_ROWS = 3;

const COLUMN: ViewStyle = { alignSelf: 'stretch', width: '100%', maxWidth: size.officeContent };
// A card's shadow reaches past its edge, and a list clips at its own. So the list stands a step
// wider than the column, and each of its parts keeps the column's edge with the same step inside.
const REACH = space.x2;
const LIST_REACH: ViewStyle = { flex: 1, marginHorizontal: -REACH };
const IN_LIST: ViewStyle = {
  ...COLUMN,
  maxWidth: size.officeContent + 2 * REACH,
  paddingHorizontal: REACH,
};
// Each act is a group of its own: space keeps two apart, with no line between them.
const ROW: ViewStyle = { ...IN_LIST, paddingBottom: space.x3 };
const HEADER: ViewStyle = { ...IN_LIST, paddingTop: space.x4, paddingBottom: space.x3 };
const PERSON_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const EMPTY: ViewStyle = { marginTop: space.x2 };
const END: ViewStyle = { ...IN_LIST, paddingTop: space.x4, paddingBottom: space.x12 };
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

/**
 * The list itself: the person's link, then every executive act as it was sent, newest first as
 * sent, each a group of its own with its date and its official pages, and more of them as the
 * reader reaches the end. An act is a sentence: a signature and a veto are drawn alike, and
 * nothing here counts, sorts or filters the list.
 */
function RecordActionsPage({ vm }: { vm: ReadyActions }): JSX.Element {
  const { t, record: recordT, report: reportT, ctx } = useRecordWords();
  const { person, items, report } = vm.data;

  // Each act carries the control on its own target; a held one is the notice alone.
  const presented = items.items.map((row, index) =>
    presentExecActionRow(row, recordT, ctx, {
      report: reportControl(report, row.reportTarget, row.title, reportT, vm.stale),
      testID: `${ACTIONS_TEST_IDS.row}-${String(index)}`,
    }),
  );
  const dropped = presented.reduce((sum, entry) => sum + entry.dropped, 0);
  const none = items.items.length === 0 && (items.status === 'end' || items.status === 'ready');

  const header = (
    <View style={HEADER}>
      <View style={PERSON_LINK}>
        <Text role="caption" tone="secondary">
          <Link href={person.recordHref} testID={ACTIONS_TEST_IDS.person}>
            {person.name}
          </Link>
        </Text>
      </View>
      {none ? (
        <View style={EMPTY}>
          <Text role="body" testID={ACTIONS_TEST_IDS.empty}>
            {t('record:ui.actions.empty')}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const end = (
    <View style={END}>
      {dropped > 0 ? (
        <Text role="caption" tone="secondary" testID={ACTIONS_TEST_IDS.newerLines}>
          {t('record:ui.newerLines')}
        </Text>
      ) : null}
    </View>
  );

  return (
    <Frame back={person.recordHref} scroll={false} offline={vm.stale}>
      <View style={LIST_REACH}>
        <List
          items={items.items}
          renderItem={(_row, index) => {
            const props = presented[index]?.props ?? null;
            // An act this build has no words for keeps its place and draws nothing.
            return props === null ? (
              <View />
            ) : (
              <View style={ROW}>
                <GroupCard>
                  <ExecActionRow {...props} />
                </GroupCard>
              </View>
            );
          }}
          keyOf={(row) => row.key}
          header={header}
          // The person is already in view: more rows load below them.
          status={items.status === 'loading' ? 'loadingMore' : items.status}
          loadingShape="row"
          end={end}
          onEndReached={items.onEndReached}
          onRetryMore={items.onRetryMore}
          testID={ACTIONS_TEST_IDS.list}
        />
      </View>
      <ReportSheetHost flow={report} testID={REPORT_SHEET_TEST_ID} />
    </Frame>
  );
}

function RecordActionsStates({ vm }: { vm: RecordActionsViewModel }): JSX.Element {
  const { t } = useRecordWords();
  switch (vm.status) {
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
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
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
                onPress: vm.onRetry,
                testID: ACTIONS_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready':
      return <RecordActionsPage vm={vm} />;
    default:
      return assertNever(vm);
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
