import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { List } from '@/ui/components/list';
import type { ListProps } from '@/ui/components/list';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { CampaignRow as Row, CampaignsViewModel } from '../view-models/campaigns.types';

import { CampaignRow } from './campaign-row';
import { CampaignRowWaiting } from './campaign-row-waiting';
import { CampaignsHead } from './campaigns-head';
import { ROW_ROOM, WAITING_ROWS } from './campaigns-head-shape';
import { errorSentence, useCampaignsT } from './use-campaigns-t';

/** One cell of the list. A state with no rows is a cell too, so the search over it is never drawn anew. */
type Cell =
  | { kind: 'row'; row: Row }
  | { kind: 'waiting'; key: string }
  | { kind: 'nothingFollowed' | 'noMatch' | 'failed' | 'offline' | 'unavailable' };

const WAITING: readonly Cell[] = WAITING_ROWS.map((key) => ({ kind: 'waiting', key }));

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const STATE: ViewStyle = { paddingTop: space.x4, gap: space.x2 };
const CENTERED: ViewStyle = { flexDirection: 'row', justifyContent: 'center' };
const END: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x6 };

function cellsOf({ answer }: CampaignsViewModel): readonly Cell[] {
  switch (answer.status) {
    case 'loading':
      return WAITING;
    case 'error':
      return [{ kind: 'failed' }];
    case 'offline':
      return [{ kind: 'offline' }];
    case 'ready': {
      const { rows, none, unavailable } = answer.data;
      return [
        ...(unavailable === null ? [] : [{ kind: 'unavailable' } as const]),
        ...rows.map((row): Cell => ({ kind: 'row', row })),
        ...(none === null ? [] : [{ kind: none }]),
      ];
    }
    default:
      return assertNever(answer);
  }
}

function keyOf(cell: Cell): string {
  if (cell.kind === 'row') return cell.row.key;
  return cell.kind === 'waiting' ? `waiting:${cell.key}` : cell.kind;
}

function StateCell({
  kind,
  vm,
}: {
  kind: Exclude<Cell['kind'], 'row' | 'waiting'>;
  vm: CampaignsViewModel;
}): JSX.Element | null {
  const t = useCampaignsT();
  const compact = useBreakpoint().breakpoint === 'compact';
  const { answer } = vm;
  switch (kind) {
    case 'nothingFollowed':
      return (
        <EmptyState
          title={t('campaigns:empty.title')}
          action={{
            label: t('campaigns:empty.action'),
            href: vm.exploreHref,
            testID: 'campaigns.empty-explore',
          }}
        />
      );
    case 'noMatch': {
      const isSearched = vm.search.text.trim() !== '';
      return (
        <View style={STATE}>
          <Text role="bodyStrong" align="center">
            {isSearched ? t('campaigns:noMatch.title') : t('campaigns:noMatch.filterTitle')}
          </Text>
          {isSearched ? (
            <View style={CENTERED}>
              <Button
                variant="secondary"
                label={t('campaigns:noMatch.clear')}
                onPress={vm.search.onClear}
                testID="campaigns.clear-search"
              />
            </View>
          ) : null}
          {vm.filter.value === 'all' ? null : (
            <View style={CENTERED}>
              <Button
                variant="quiet"
                label={t('campaigns:noMatch.reset')}
                onPress={vm.onReset}
                testID="campaigns.reset"
              />
            </View>
          )}
        </View>
      );
    }
    case 'failed':
      return answer.status === 'error' ? (
        <EmptyState
          kind="error"
          title={t('common:states.errorTitle')}
          body={errorSentence(answer.code, t)}
          action={{
            label: t('common:ui.retry'),
            onPress: answer.onRetry,
            testID: 'campaigns.retry',
          }}
        />
      ) : null;
    case 'offline':
      return answer.status === 'offline' ? (
        <EmptyState
          title={t('common:states.offlineTitle')}
          body={t('common:states.offlineBody')}
          action={{
            label: t('common:ui.retry'),
            onPress: answer.onRetry,
            testID: 'campaigns.retry',
          }}
        />
      ) : null;
    case 'unavailable': {
      const gone = answer.status === 'ready' ? answer.data.unavailable : null;
      return gone === null ? null : (
        <Notice
          kind="info"
          stacked={compact}
          text={
            gone.status === 'failed'
              ? t('campaigns:unavailable.failed')
              : t('campaigns:unavailable.text', { count: gone.count })
          }
          action={{
            label: t('campaigns:unavailable.remove'),
            onPress: gone.onRemove,
            testID: 'campaigns.unavailable-remove',
          }}
          testID="campaigns.unavailable"
        />
      );
    }
    default:
      return assertNever(kind);
  }
}

/** The page's one list: what stands over the rows, the rows, and in their place what there is to say. */
export function CampaignsList({ vm }: { vm: CampaignsViewModel }): JSX.Element {
  const t = useCampaignsT();
  const layout = useBreakpoint();
  const { answer } = vm;
  const ready = answer.status === 'ready' ? answer : null;
  // The list runs the width of the column, so a card's shadow is not cut at its edge; each cell keeps
  // the gutter itself.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const inset: ViewStyle = { paddingHorizontal: layout.gutter };

  const renderItem = (cell: Cell): ReactElement => (
    <View style={[inset, ROW_ROOM]}>
      {cell.kind === 'row' ? (
        <CampaignRow row={cell.row} onDiscuss={vm.onDiscuss} />
      ) : cell.kind === 'waiting' ? (
        <CampaignRowWaiting />
      ) : (
        <StateCell kind={cell.kind} vm={vm} />
      )}
    </View>
  );
  const status: ListProps<Cell>['status'] = ready === null ? 'end' : ready.data.list.status;

  return (
    <View style={[FILL, bleed]}>
      <List<Cell>
        items={cellsOf(vm)}
        renderItem={renderItem}
        keyOf={keyOf}
        typeOf={(cell) => cell.kind}
        status={status}
        loadingShape="row"
        header={
          <View style={inset}>
            <CampaignsHead vm={vm} />
          </View>
        }
        end={
          ready !== null && ready.data.rows.length > 0 ? (
            <View style={[inset, END]}>
              <Text role="caption" tone="secondary">
                {t('campaigns:privacy')}
              </Text>
            </View>
          ) : null
        }
        {...(ready === null
          ? {}
          : {
              onEndReached: ready.data.list.onEndReached,
              onRetryMore: ready.data.list.onRetryMore,
            })}
        onRefresh={vm.onRefresh}
        refreshing={ready?.refreshing ?? false}
        testID="campaigns.list"
      />
    </View>
  );
}
