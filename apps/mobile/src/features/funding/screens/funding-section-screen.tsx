import { assertNever, sentOrNull } from '@citizenrun/shared';
import type { ErrorCode, MoneyGroupName, MoneyRow } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';
import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useShareOffer } from '@/lib/shares-open';
import { EmptyState } from '@/ui/components/empty-state';
import { FundingSection } from '@/ui/components/funding-section';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import {
  presentFundingPeriod,
  presentFundingScope,
  presentLobbyingGroup,
  presentPeriodSources,
} from '@/ui/present/present-funding';
import type { FundingT, ShowAllState, TopicRowsGroupState } from '@/ui/present/present-funding';
import { presentLine } from '@/ui/present/present-line';
import { periodName, presentMoneyHistory } from '@/ui/present/present-money-depth';
import { space } from '@/ui/tokens';

import { FUNDING_TEST_IDS } from '../components/funding-ids';
import { FundingLoading, SECTION } from '../components/funding-section-loading';
import { errorSentence, useFundingWords } from '../components/funding-words';
import { LANDING, LANDING_STYLE, useLandOnce } from '../components/land-once';
import { canShareMoney, MoneyShare } from '../components/money-share';
import { MoneySources } from '../components/money-sources';
import { FUNDING_GROUPS } from '../view-models/constants';
import {
  allKey,
  historyOf,
  holdsMoney,
  levelOf,
  noReportLine,
} from '../view-models/funding-section.build';
import type { FundingSectionData, FundingSectionModel } from '../view-models/funding-section.types';
import { FUNDING_DEPTH_TEST_IDS } from '../view-models/test-ids';
import { useFundingSection } from '../view-models/use-funding-section';

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };

const PART_TEST_IDS = {
  scope: 'funding.scope',
  period: FUNDING_TEST_IDS.period,
  footer: FUNDING_TEST_IDS.footer,
} as const;

/** The section when its answer failed: its heading, the code's sentence and another try. */
function FundingFailed({ code, onRetry }: { code: ErrorCode; onRetry: () => void }): JSX.Element {
  const { t } = useFundingWords();
  const title = t('funding:ui.section.title');
  return (
    <View role="region" aria-label={title} style={SECTION} testID={FUNDING_TEST_IDS.section}>
      <SectionHeader label={title} level={2} />
      <EmptyState
        kind="error"
        art="none"
        title={errorSentence(code, t)}
        action={{
          label: t('common:ui.retry'),
          onPress: onRetry,
          testID: FUNDING_TEST_IDS.sectionRetry,
        }}
      />
    </View>
  );
}

/** A line as text, and whether it was left out because this build has no words for it. */
function worded(line: RenderedLine | null, t: FundingT): { text: string | null; dropped: number } {
  if (line === null) {
    return { text: null, dropped: 0 };
  }
  const text = presentLine(line, t);
  return { text, dropped: text === null ? 1 : 0 };
}

const nothing = (): void => undefined;

/**
 * The section with its answer: every line as the server sent it, in its order. The screen holds
 * what is visual only: which groups stand open.
 */
function FundingReady({ data }: { data: FundingSectionData }): JSX.Element {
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
    setExpanded(new Set());
  }
  // A link to a line with no row of its own lands on the section.
  const frame = useRef<ViewInstance>(null);
  const landsOnSection = focus?.param === 'link' || focus?.param === 'none';
  useLandOnce(frame, landsOnSection);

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
  let periodProps = null;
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
    periodProps = {
      ...presented.props,
      ...(sources.props === null ? {} : { sources: <MoneySources {...sources.props} /> }),
      ...(isShared
        ? {
            share: (
              <MoneyShare
                period={{ personId: money.personId, scope: money.scope, cycle }}
                name={periodName({ level, cycle, ...daysOf(cycle) }, funding, ctx)}
              />
            ),
          }
        : {}),
    };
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
  // The campaigns the list draws: one with nothing to say of it has no entry there.
  const listed = history.props?.entries.length ?? 0;
  const footer = worded(money.footer, funding);
  const dropped =
    periodDropped +
    sources.dropped +
    lobbying.dropped +
    history.dropped +
    reason.dropped +
    seat.dropped +
    footer.dropped;

  return (
    <View
      ref={frame}
      style={landsOnSection ? [SECTION, LANDING_STYLE] : SECTION}
      {...(landsOnSection ? LANDING : {})}
    >
      <FundingSection
        title={t('funding:ui.section.title')}
        {...(scope === undefined ? {} : { scope })}
        lobbying={lobbying.group}
        periodLoading={periodLoading}
        coverageLine={
          reason.text ?? (holdsMoney(money, funding, ctx) ? null : t('funding:ui.nothing'))
        }
        seatLine={seat.text}
        periods={periods}
        periodsLabel={t('funding:ui.screen.title')}
        selectedCycle={selectedCycle}
        onSelectCycle={data.onSelectCycle}
        period={periodProps}
        history={history.props}
        historyLink={
          // With one campaign in it the list has nothing the section does not show.
          listed < 2
            ? null
            : {
                label: t('funding:ui.history.link', { total: listed }),
                testID: FUNDING_DEPTH_TEST_IDS.historyLink,
              }
        }
        footer={footer.text ?? ''}
        newerLines={dropped > 0 ? t('funding:ui.newerLines') : null}
        partTestIDs={PART_TEST_IDS}
        headingLevel={2}
        testID={FUNDING_TEST_IDS.section}
      />
    </View>
  );
}

/**
 * The Funding section inside a host screen, the same on a person's page and on its own screen.
 * Nothing is drawn for a null model: a section that is switched off leaves no trace.
 */
export function FundingSectionBlock({ model }: { model: FundingSectionModel }): JSX.Element | null {
  if (model === null) {
    return null;
  }
  switch (model.status) {
    case 'loading':
      return <FundingLoading />;
    case 'error':
      return <FundingFailed code={model.code} onRetry={model.onRetry} />;
    case 'ready':
      return <FundingReady key={model.data.money.personId} data={model.data} />;
    default:
      return assertNever(model);
  }
}

/** The pseudo-screen funding-section: the section alone in a page-wide frame. */
export function FundingSectionScreenView({ vm }: { vm: FundingSectionModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID={FUNDING_TEST_IDS.sectionScreen}>
      <View style={PAGE}>
        <FundingSectionBlock model={vm} />
      </View>
    </Screen>
  );
}

/**
 * A person's own Funding section inside their page: it reads the section and draws it. The person's
 * page loads it, with the funding catalog, on demand, so the page's first load carries none of it.
 */
export function FundingSectionForPerson({
  personId,
  onAnswered,
}: {
  personId: string;
  /** Called before the answer is seen: whether the section has something to read. */
  onAnswered?: (came: boolean) => void;
}): JSX.Element | null {
  const model = useFundingSection({ personId, shown: true, focus: null, cycle: null });
  const { funding, ctx } = useFundingWords();
  const answered = model?.status !== 'loading';
  const came = model?.status === 'ready' && holdsMoney(model.data.money, funding, ctx);
  useLayoutEffect(() => {
    if (answered) onAnswered?.(came);
  }, [answered, came, onAnswered]);
  return <FundingSectionBlock model={model} />;
}
