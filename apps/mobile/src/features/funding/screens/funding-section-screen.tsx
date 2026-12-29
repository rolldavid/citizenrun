import { assertNever, sentOrNull } from '@citizenrun/shared';
import type { ErrorCode, MoneyGroupName, MoneyRow } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useShareOffer } from '@/lib/shares-open';
import { EmptyState } from '@/ui/components/empty-state';
import { FundingSection } from '@/ui/components/funding-section';
import { MoneyRowDetail } from '@/ui/components/money-row-detail';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import {
  COVERAGE_LINK_ID,
  presentFundingPeriod,
  presentFundingScope,
  presentLobbyingGroup,
  presentLobbyingRowDetail,
  presentMoneyRowDetail,
  presentPeriodSources,
  presentSpendingRowDetail,
} from '@/ui/present/present-funding';
import type {
  FundingT,
  ReportControl,
  ShowAllState,
  SpendingRowShape,
  TopicRowsGroupState,
} from '@/ui/present/present-funding';
import { presentLine } from '@/ui/present/present-line';
import {
  periodName,
  presentCoverageLink,
  presentMoneyHistory,
} from '@/ui/present/present-money-depth';
import { reportControl } from '@/ui/present/present-report-sheet';
import { space } from '@/ui/tokens';

import {
  FUNDING_TEST_IDS,
  REPORT_SHEET_TEST_ID,
  SOURCES_METHOD_HREF,
} from '../components/funding-ids';
import { FundingLoading, SECTION } from '../components/funding-section-loading';
import { errorSentence, useFundingWords } from '../components/funding-words';
import { LANDING, LANDING_STYLE, useLandOnce } from '../components/land-once';
import { canShareMoney, MoneyShare } from '../components/money-share';
import { MoneySources } from '../components/money-sources';
import { ReportSheetHost } from '../components/report-sheet-host';
import { FUNDING_GROUPS } from '../view-models/constants';
import { allKey, historyOf, levelOf } from '../view-models/funding-section.build';
import type { FundingSectionData, FundingSectionModel } from '../view-models/funding-section.types';
import { FUNDING_DEPTH_TEST_IDS } from '../view-models/test-ids';
import { useFundingSection } from '../view-models/use-funding-section';

/**
 * The detail that is shown: a money row's, a payment's or a lobbying report's, by the key of its
 * row; `open` false while the sheet leaves. One at a time.
 */
type ShownDetail = { kind: 'row' | 'payment' | 'lobbying'; key: string; open: boolean };

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };

const PART_TEST_IDS = {
  method: FUNDING_TEST_IDS.methodLink,
  scope: 'funding.scope',
  period: FUNDING_TEST_IDS.period,
  notShown: FUNDING_TEST_IDS.notShown,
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

/** The row with this key among the rows the section holds: a short list, a group's loaded pages, or named topic rows. */
function findRow(data: FundingSectionData, key: string): MoneyRow | null {
  for (const period of data.money.periods) {
    for (const group of period.groups) {
      const row = group.rows.find((each) => each.key === key);
      if (row !== undefined) return row;
    }
  }
  for (const entry of Object.values(data.all)) {
    const row = entry.rows.find((each) => each.key === key);
    if (row !== undefined) return row;
  }
  if (data.committees !== null) {
    for (const entry of Object.values(data.committees.rows)) {
      const row = entry.rows.find((each) => each.key === key);
      if (row !== undefined) return row;
    }
  }
  return null;
}

/** The row a link into the page names, once it is among the rows held and has a detail to open. */
function focusedRow(data: FundingSectionData): MoneyRow | null {
  if (data.focus?.param !== 'row') {
    return null;
  }
  const row = findRow(data, data.focus.value);
  return row === null || row.underReview ? null : row;
}

/** The payment row with this key and the heading of the spending it stands under, in any period. */
function findPayment(
  data: FundingSectionData,
  key: string,
): { row: SpendingRowShape; heading: RenderedLine } | null {
  for (const period of data.money.periods) {
    for (const purpose of period.spending?.purposes ?? []) {
      const row = purpose.rows.find((each) => each.key === key);
      if (row !== undefined && period.spending !== null) {
        return { row, heading: period.spending.heading };
      }
    }
  }
  return null;
}

/** A report control that closes the row's detail before it opens the sheet: one overlay at a time. */
function afterClosing(control: ReportControl, close: () => void): ReportControl {
  if (control === null || 'href' in control || 'disabled' in control) {
    return control;
  }
  return {
    label: control.label,
    onPress: () => {
      close();
      control.onPress();
    },
  };
}

const nothing = (): void => undefined;

/**
 * The section with its answer: every line as the server sent it, in its order. The screen holds
 * what is visual only: which groups stand open and which row's detail is shown.
 */
function FundingReady({ data, stale }: { data: FundingSectionData; stale: boolean }): JSX.Element {
  const { t, funding, report: reportT, ctx } = useFundingWords();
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
  // The row whose detail is shown; `open` false while the sheet leaves.
  const canLand = !hasChosenScope && !periodLoading;
  const landing = canLand ? focusedRow(data) : null;
  const [detail, setDetail] = useState<ShownDetail | null>(() =>
    landing === null ? null : { kind: 'row', key: landing.key, open: true },
  );
  // The hook drops the open groups on selection, even if the last answer stays on screen.
  const [previousScope, setPreviousScope] = useState(requestedScope);
  if (previousScope !== requestedScope) {
    setPreviousScope(requestedScope);
    setExpanded(new Set());
    setDetail(null);
  }
  // A link into the page lands once: its row's detail opens when the row first arrives, and a later
  // answer never opens it again.
  const landed = useRef(landing !== null);
  const landingKey = landing?.key ?? null;
  useEffect(() => {
    if (landingKey === null || landed.current) return;
    landed.current = true;
    setDetail({ kind: 'row', key: landingKey, open: true });
  }, [landingKey]);
  // A link to a line with no row of its own lands on the section.
  const frame = useRef<ViewInstance>(null);
  const landsOnSection = focus?.param === 'link' || focus?.param === 'none';
  useLandOnce(frame, landsOnSection);

  const closeDetail = (): void => {
    setDetail((current) => (current === null ? null : { ...current, open: false }));
  };

  const period = money.periods.find((each) => each.cycle === selectedCycle) ?? null;
  const level = levelOf(money);
  const onRecord = historyOf(money);
  /** The days of a period of this scope, as the history has them; null from an older answer. */
  const daysOf = (cycle: number): { from: string | null; to: string | null } | null =>
    onRecord.find((each) => each.scope === money.scope && each.cycle === cycle) ?? null;
  // Where the selected period's money comes from, with the filing the breakdown was read from.
  const sources =
    period === null || period.coverageLine !== null
      ? { props: null, dropped: 0 }
      : presentPeriodSources(
          {
            individuals: sentOrNull(period.sourceLines),
            withheld: sentOrNull(period.sourcesWithheld),
            committees: sentOrNull(period.committeeSourceLines),
          },
          funding,
          ctx,
          {
            methodHref: SOURCES_METHOD_HREF,
            receipt: period.sources,
            testID: FUNDING_DEPTH_TEST_IDS.sources,
          },
        );
  // The reports filed with the state about the person belong to the scope, not to a period.
  const lobbying = presentLobbyingGroup(money.lobbying, funding, ctx, {
    onOpenRow: (key) => {
      setDetail({ kind: 'lobbying', key, open: true });
    },
  });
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
      asFiled: money.asFiled,
      stateSiteUrl: money.stateSiteUrl,
      focusedRowKey: landingKey ?? firstTopicRowKey,
      onOpenRow: (row) => {
        setDetail({ kind: 'row', key: row.key, open: true });
      },
      onOpenPayment: (key) => {
        setDetail({ kind: 'payment', key, open: true });
      },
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
      noneReport: (which) =>
        reportControl(data.report, period.noneReportTargets[which], money.name, reportT, stale),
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
  const coverage = worded(money.coverageLine, funding);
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
  const notShown = worded(money.notShown, funding);
  const footer = worded(money.footer, funding);
  const dropped =
    periodDropped +
    sources.dropped +
    lobbying.dropped +
    history.dropped +
    coverage.dropped +
    seat.dropped +
    notShown.dropped +
    footer.dropped;

  const row = periodLoading || detail?.kind !== 'row' ? null : findRow(data, detail.key);
  const rowDetail =
    row === null || row.underReview || detail === null
      ? null
      : presentMoneyRowDetail(row, funding, ctx, {
          open: detail.open,
          onClose: closeDetail,
          onOpenLink: data.onOpenLink,
          report: afterClosing(
            reportControl(data.report, row.reportTarget, row.committee.name, reportT, stale),
            closeDetail,
          ),
          // No share control: the app has no share menu to offer the row's link from.
          share: null,
          testID: FUNDING_TEST_IDS.detail,
        });
  // A payment's or a lobbying report's detail: its sentence again and the filing it was read from.
  const filedBind =
    periodLoading || detail === null
      ? null
      : {
          open: detail.open,
          onClose: closeDetail,
          onOpenLink: data.onOpenLink,
          testID: FUNDING_TEST_IDS.detail,
        };
  const payment =
    filedBind === null || detail?.kind !== 'payment' ? null : findPayment(data, detail.key);
  const report =
    filedBind === null || detail?.kind !== 'lobbying'
      ? undefined
      : money.lobbying.find((each) => each.key === detail.key);
  const detailProps =
    rowDetail ??
    (filedBind === null
      ? null
      : payment !== null
        ? presentSpendingRowDetail(payment.row, payment.heading, funding, filedBind)
        : report !== undefined
          ? presentLobbyingRowDetail(report, funding, ctx, filedBind)
          : null);

  return (
    <View
      ref={frame}
      style={landsOnSection ? [SECTION, LANDING_STYLE] : SECTION}
      {...(landsOnSection ? LANDING : {})}
    >
      <FundingSection
        title={t('funding:ui.section.title')}
        method={{ label: t('funding:ui.section.method'), href: data.methodHref }}
        {...(scope === undefined ? {} : { scope })}
        lobbying={lobbying.group}
        periodLoading={periodLoading}
        coverageLine={coverage.text}
        coverageLink={
          coverage.text === null
            ? null
            : presentCoverageLink(money.coverageLine, money.coverageUrl, funding, COVERAGE_LINK_ID)
        }
        seatLine={seat.text}
        periods={periods}
        periodsLabel={t('funding:ui.screen.title')}
        selectedCycle={selectedCycle}
        onSelectCycle={data.onSelectCycle}
        period={periodProps}
        history={history.props}
        historyLink={
          // With one campaign on record the list has nothing the section does not show.
          onRecord.length < 2
            ? null
            : {
                label: t('funding:ui.history.link', { total: onRecord.length }),
                testID: FUNDING_DEPTH_TEST_IDS.historyLink,
              }
        }
        notShown={notShown.text === null ? null : { text: notShown.text, href: data.notShownHref }}
        footer={footer.text ?? ''}
        newerLines={dropped > 0 ? t('funding:ui.newerLines') : null}
        partTestIDs={PART_TEST_IDS}
        headingLevel={2}
        testID={FUNDING_TEST_IDS.section}
      />
      {detailProps === null ? null : <MoneyRowDetail {...detailProps} />}
      <ReportSheetHost flow={data.report} testID={REPORT_SHEET_TEST_ID} />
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
      return <FundingReady key={model.data.money.personId} data={model.data} stale={model.stale} />;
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
  /** Called before the answer is seen: whether the section has come, or failed or is not sent. */
  onAnswered?: (came: boolean) => void;
}): JSX.Element | null {
  const model = useFundingSection({ personId, shown: true, focus: null, cycle: null });
  const answered = model?.status !== 'loading';
  const came = model?.status === 'ready';
  useLayoutEffect(() => {
    if (answered) onAnswered?.(came);
  }, [answered, came, onAnswered]);
  return <FundingSectionBlock model={model} />;
}
