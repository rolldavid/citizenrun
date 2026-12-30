import { sentOrNull } from '@citizenrun/shared';
import type { MoneyGroupName, MoneyPeriod, MoneyRow } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';
import { useState } from 'react';

import { useShareOffer } from '@/lib/shares-open';
import type { FundingPeriodProps } from '@/ui/components/funding-period';
import type { FundingSectionProps } from '@/ui/components/funding-section';
import type { MoneyHistoryProps } from '@/ui/components/money-history';
import {
  presentFundingPeriod,
  presentFundingScope,
  presentLobbyingGroup,
  presentPeriodSources,
} from '@/ui/present/present-funding';
import type {
  FundingT,
  PeriodSourcesView,
  ShowAllState,
  TopicRowsGroupState,
} from '@/ui/present/present-funding';
import { presentLine } from '@/ui/present/present-line';
import { periodName, presentMoneyHistory } from '@/ui/present/present-money-depth';

import { FUNDING_GROUPS } from '../view-models/constants';
import {
  allKey,
  historyOf,
  holdsMoney,
  levelOf,
  noReportLine,
} from '../view-models/funding-section.build';
import type { FundingSectionData } from '../view-models/funding-section.types';
import { FUNDING_DEPTH_TEST_IDS } from '../view-models/test-ids';

import { FUNDING_TEST_IDS } from './funding-ids';
import { useFundingWords } from './funding-words';
import { canShareMoney } from './money-share';
import type { SharedPeriod } from './money-share';

/** A line as text, and whether it was left out because this build has no words for it. */
function worded(line: RenderedLine | null, t: FundingT): { text: string | null; dropped: number } {
  if (line === null) {
    return { text: null, dropped: 0 };
  }
  const text = presentLine(line, t);
  return { text, dropped: text === null ? 1 : 0 };
}

const nothing = (): void => undefined;

/** A person's money in words, for the section and for the rows on their page alike. */
export type FundingShown = {
  scope: FundingSectionProps['scope'] | undefined;
  /** The requested scope is waiting for its periods. */
  periodLoading: boolean;
  /** The selected period as it was sent, and in words; null with none. */
  period: MoneyPeriod | null;
  props: FundingPeriodProps | null;
  /** What the period leads with, and whether the reports state another amount. */
  total: { cents: number | null; conflict: boolean } | null;
  /** Shares what was raised; null where that cannot be shared. */
  share: { period: SharedPeriod; name: string } | null;
  sources: PeriodSourcesView | null;
  lobbying: FundingPeriodProps['groups'][number] | null;
  /** Why there is nothing to show; null where there is something. */
  coverageLine: string | null;
  seatLine: string | null;
  periods: FundingSectionProps['periods'];
  history: MoneyHistoryProps | null;
  footer: string;
  /** Lines were left out that this build has no words for. */
  hasNewerLines: boolean;
};

const NONE_EXPANDED: ReadonlySet<string> = new Set();

/**
 * A person's money as the server sent it, every line in its order. It holds what is visual only: which
 * groups stand open. `first` is how many rows of a group stand before "Show all".
 */
export function useFundingShown(data: FundingSectionData, first?: number): FundingShown {
  const { t, funding, ctx } = useFundingWords();
  const { money, selectedCycle, focus } = data;
  const requestedScope = data.scope?.value ?? money.scope;
  const periodLoading = requestedScope !== money.scope;
  // Only a manual choice ends the link's focus. The hook may first switch to the linked scope.
  const [hasChosenScope, setHasChosenScope] = useState(false);
  const selectScope = (value: string): void => {
    setHasChosenScope(true);
    data.scope?.onSelect(value);
  };
  const scope = presentFundingScope(
    data.scope === null ? null : { ...data.scope, onSelect: selectScope, views: money.scopeViews },
    funding,
  );

  // The groups whose "Show all" stands open, each as '<cycle>:<group>'. A group whose pages are
  // held when the section first draws starts open; "Show fewer" closes one and keeps its pages.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(Object.keys(data.all)),
  );
  // The row a link into the page names is focused where it stands.
  const canLand = !hasChosenScope && !periodLoading;
  const landingKey = canLand && focus?.param === 'row' ? focus.value : null;
  // The hook drops the open groups on selection, even if the last answer stays on screen.
  const [previousScope, setPreviousScope] = useState(requestedScope);
  if (previousScope !== requestedScope) {
    setPreviousScope(requestedScope);
    setExpanded(NONE_EXPANDED);
  }
  const period = money.periods.find((each) => each.cycle === selectedCycle) ?? null;
  const level = levelOf(money);
  const onRecord = historyOf(money);
  /** The days of a period of this scope, as the history has them; null from an older answer. */
  const daysOf = (cycle: number): { from: string | null; to: string | null } | null =>
    onRecord.find((each) => each.scope === money.scope && each.cycle === cycle) ?? null;
  // Where the selected period's money comes from.
  const sources =
    period === null || period.coverageLine !== null
      ? { props: null, dropped: 0 }
      : presentPeriodSources(
          {
            individuals: sentOrNull(period.sourceLines),
            committees: sentOrNull(period.committeeSourceLines),
          },
          funding,
          { testID: FUNDING_DEPTH_TEST_IDS.sources },
        );
  // The reports filed with the state about the person belong to the scope, not to a period.
  const lobbying = presentLobbyingGroup(money.lobbying, funding, ctx);
  const sharesOpen = useShareOffer();
  let periodProps: FundingPeriodProps | null = null;
  let share: FundingShown['share'] = null;
  let periodDropped = 0;
  let periodTotal: { cents: number | null; conflict: boolean } | null = null;
  if (period !== null) {
    const { cycle } = period;
    const showAll: Record<string, ShowAllState<MoneyRow> | undefined> = {};
    const open = new Set<string>();
    for (const group of FUNDING_GROUPS) {
      const key = allKey(cycle, group);
      showAll[group] = data.all[key];
      if (expanded.has(key)) open.add(group);
    }
    let topicRows: Partial<Record<'campaign' | 'earmarked', TopicRowsGroupState<MoneyRow>>> | null =
      null;
    let firstTopicRowKey: string | null = null;
    if (data.committees !== null) {
      const campaign = data.committees.rows[allKey(cycle, 'campaign')];
      const earmarked = data.committees.rows[allKey(cycle, 'earmarked')];
      topicRows = {
        ...(campaign === undefined ? {} : { campaign }),
        ...(earmarked === undefined ? {} : { earmarked }),
      };
      if (canLand && focus?.param === 'committees') {
        const first =
          campaign?.status === 'ready' && campaign.rows.length > 0
            ? campaign.rows[0]
            : earmarked?.status === 'ready' && earmarked.rows.length > 0
              ? earmarked.rows[0]
              : undefined;
        firstTopicRowKey = first?.key ?? null;
      }
    }
    const presented = presentFundingPeriod<MoneyRow, MoneyGroupName>(period, funding, ctx, {
      testID: FUNDING_TEST_IDS.sectionPeriod,
      level,
      days: daysOf(cycle),
      defaultCycle: money.defaultCycle,
      stateSummary: money.stateSummary,
      cash: sentOrNull(money.cash),
      focusedRowKey: landingKey ?? firstTopicRowKey,
      showAll,
      expanded: open,
      ...(first === undefined ? {} : { first }),
      onShowAll: (group) => {
        const key = allKey(cycle, group);
        setExpanded((current) => new Set([...current, key]));
        // Pages already held open again with no request, and a group sent whole has none to ask for.
        const sent = period.groups.find((each) => each.group === group);
        if (data.all[key] === undefined && sent?.showAll !== null) data.onShowAll(cycle, group);
      },
      onShowFewer: (group) => {
        const key = allKey(cycle, group);
        setExpanded((current) => new Set([...current].filter((each) => each !== key)));
      },
      topicRows,
      onClearTopicRows: data.committees?.onClear ?? nothing,
    });
    periodDropped = presented.dropped;
    periodTotal = presented.total;
    const isShared =
      sharesOpen &&
      period.coverageLine === null &&
      canShareMoney(presented.total, daysOf(cycle)?.to ?? null, period.severalCampaigns === true);
    periodProps = presented.props;
    share = isShared
      ? {
          period: { personId: money.personId, scope: money.scope, cycle },
          name: periodName({ level, cycle, ...daysOf(cycle) }, funding, ctx),
        }
      : null;
  }

  const periods = money.periods.map((each) => {
    const { cycle, soFar } = each;
    const name = periodName({ level, cycle, ...daysOf(cycle) }, funding, ctx);
    return { cycle, label: soFar ? t('funding:ui.period.soFar', { period: name }) : name };
  });
  const reason = worded(noReportLine(money), funding);
  const seat = worded(money.seat?.line ?? null, funding);
  const history = presentMoneyHistory(
    onRecord,
    funding,
    ctx,
    period === null || periodTotal === null || periodLoading
      ? null
      : { scope: money.scope, cycle: period.cycle, ...periodTotal },
    FUNDING_DEPTH_TEST_IDS.history,
  );
  const footer = worded(money.footer, funding);
  const dropped =
    periodDropped +
    sources.dropped +
    lobbying.dropped +
    history.dropped +
    reason.dropped +
    seat.dropped +
    footer.dropped;

  return {
    scope,
    periodLoading,
    period,
    props: periodProps,
    total: periodTotal,
    share,
    sources: sources.props,
    lobbying: lobbying.group,
    coverageLine: reason.text ?? (holdsMoney(money, funding, ctx) ? null : t('funding:ui.nothing')),
    seatLine: seat.text,
    periods,
    history: history.props,
    footer: footer.text ?? '',
    hasNewerLines: dropped > 0,
  };
}
