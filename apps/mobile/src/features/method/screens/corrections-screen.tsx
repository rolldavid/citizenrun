import { assertNever, methodPageMeta } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { head } from '@/platform/head';
import { LabelChangeRow } from '@/ui/components/label-change-row';
import type { LabelChangeRowProps } from '@/ui/components/label-change-row';
import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { Screen } from '@/ui/components/screen';
import { RowsCard } from '@/ui/components/rows-card';
import { Text } from '@/ui/components/text';
import { presentCorrection } from '@/ui/present/present-corrections';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { useMethodWords } from '../components/method-words';
import { LINK_ROW, PageFailed, PageNotFound, PageOffline, leave } from '../components/page-states';
import { usePublicPageReady } from '../components/public-page';
import type { CorrectionsViewModel } from '../view-models/corrections.types';
import { useCorrectionsViewModel } from '../view-models/use-corrections-view-model';

type ReadyCorrections = Extract<CorrectionsViewModel, { status: 'ready' }>;
/** One entry of the log as it is drawn: its row, under the id it was sent with. */
type Entry = { id: string; row: Omit<LabelChangeRowProps, 'testID'> };

const SCREEN_TEST_ID = 'corrections.screen';
const LIST_TEST_ID = 'corrections.list';
/** The base of each entry's id, by position. */
const ITEM_TEST_ID = 'corrections.item';

const FILL: ViewStyle = { flex: 1 };
const HEADER: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x2 };
const NONE: ViewStyle = { paddingBottom: space.x8 };
// Each change stands on a card of its own: space keeps two apart.
const ITEM: ViewStyle = { paddingBottom: space.x3 };

function keyOf(entry: Entry): string {
  return entry.id;
}

type LogProps = {
  /** Null while the log loads for the first time. */
  vm: ReadyCorrections | null;
};

/**
 * The change log: what it lists and the way to the page that says how reports are decided, then
 * every change as it was sent, newest first, a page at a time. With no change yet it says so in a
 * sentence. An entry names what changed and never who reported it.
 */
/** An entry's sentence, read as possibly missing: the server sends one, the screen does not rely on it. */
function sentLine<Line>(item: { readonly line: Line | null }): Line | null {
  return item.line;
}

function Log({ vm }: LogProps): JSX.Element {
  const { t, lines, ctx } = useMethodWords();
  const layout = useBreakpoint();
  // The list reaches the column's edges, so what it draws itself and the rows share one gutter.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const gutter: ViewStyle = { paddingHorizontal: layout.gutter };

  const sent = vm?.data.items.items;
  const entries = useMemo<readonly Entry[]>(
    () =>
      (sent ?? []).flatMap((entry) => {
        // Every entry is sent with its sentence; an entry that arrives with none anyway, or with a
        // sentence this build has no words for, is left out.
        const line = sentLine(entry.item);
        const row = line === null ? null : presentCorrection({ ...entry.item, line }, lines, ctx);
        if (row === null) return [];
        const subject =
          row.subject === null ? null : { label: row.subject.label, href: entry.href };
        return [{ id: entry.item.id, row: { ...row, subject } }];
      }),
    [sent, lines, ctx],
  );

  const header: ReactElement | null =
    vm === null ? null : (
      <View style={[HEADER, gutter]}>
        <Text role="body" selectable={true}>
          {t('method:corrections.lead')}
        </Text>
        <Link href={vm.data.howHref} row={LINK_ROW} testID="corrections.how">
          {t('method:title')}
        </Link>
      </View>
    );
  // No change recorded yet: a sentence under the lead, and nothing drawn.
  const none: ReactElement | null =
    vm !== null && vm.data.items.items.length === 0 ? (
      <View style={[NONE, gutter]}>
        <Text role="body" selectable={true} testID="corrections.none">
          {t('method:corrections.none')}
        </Text>
      </View>
    ) : null;

  return (
    <View style={[FILL, bleed]}>
      <List
        items={entries}
        keyOf={keyOf}
        renderItem={(entry, index) => (
          <View style={[gutter, ITEM]}>
            <RowsCard>
              <LabelChangeRow {...entry.row} testID={`${ITEM_TEST_ID}-${String(index)}`} />
            </RowsCard>
          </View>
        )}
        header={header}
        loadingShape="plainRow"
        status={vm === null ? 'loading' : vm.data.items.status}
        {...(header === null ? {} : { empty: header })}
        end={none}
        {...(vm === null
          ? {}
          : {
              onEndReached: vm.data.items.onEndReached,
              onRetryMore: vm.data.items.onRetryMore,
              onRefresh: vm.data.onRefresh,
              refreshing: vm.refreshing,
            })}
        testID={LIST_TEST_ID}
      />
    </View>
  );
}

function CorrectionsBody({ vm }: { vm: CorrectionsViewModel }): JSX.Element {
  switch (vm.status) {
    case 'loading':
      return <Log vm={null} />;
    case 'ready':
      return <Log vm={vm} />;
    case 'notFound':
      return (
        <PageNotFound testID="corrections.not-found" actionTestID="corrections.not-found-action" />
      );
    case 'error':
      return (
        <PageFailed code={vm.code} onRetry={vm.onRetry} retryTestID={`${SCREEN_TEST_ID}-retry`} />
      );
    case 'offline':
      return <PageOffline onRetry={vm.onRetry} retryTestID={`${SCREEN_TEST_ID}-retry`} />;
    default:
      return assertNever(vm);
  }
}

/**
 * SCR-corrections: the public change log in every state of its view-model. The bar and its title
 * stay through all of them; the log is a list that scrolls by itself.
 */
export function CorrectionsScreenView({ vm }: { vm: CorrectionsViewModel }): JSX.Element {
  const { t } = useMethodWords();
  usePublicPageReady(vm.status === 'ready' ? vm.data.publicPage : null);
  const listed = vm.status === 'ready' || vm.status === 'loading';
  return (
    <Screen
      width="longForm"
      // The log scrolls in its list; every other state in the screen.
      scroll={!listed}
      offline={vm.status === 'ready' && vm.stale}
      appBar={{ variant: 'screen', title: t('method:corrections.title'), onBack: leave }}
      testID={SCREEN_TEST_ID}
    >
      <CorrectionsBody vm={vm} />
    </Screen>
  );
}

export function CorrectionsScreen(): JSX.Element {
  const { plain } = useMethodWords();
  const vm = useCorrectionsViewModel();
  // The title's address is no part of it.
  const { title } = methodPageMeta({ page: 'corrections', path: '/corrections' }, plain, '');
  return (
    <>
      <head.Title>{title}</head.Title>
      <CorrectionsScreenView vm={vm} />
    </>
  );
}
