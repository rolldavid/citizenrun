import { assertNever, measurePageMeta, typeRoles } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { ComponentProps, JSX, ReactElement, ReactNode, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewInstance, ViewStyle } from 'react-native';

import { ShareMenu } from '@/features/safety';
import { goBack } from '@/lib/navigation';
import { useSharesOpen } from '@/lib/shares-open';
import { head } from '@/platform/head';
import { Button, QUIET_EDGE } from '@/ui/components/button';
import { ConfidenceBadge } from '@/ui/components/confidence-badge';
import { EmptyState } from '@/ui/components/empty-state';
import { LabelChangeRow } from '@/ui/components/label-change-row';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { RowsCard } from '@/ui/components/rows-card';
import { Rule } from '@/ui/components/rule';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { UnderReview } from '@/ui/components/under-review';
import type { DisplayValue } from '@/ui/display-value';
import type { ReportControl } from '@/ui/present/present-funding';
import { presentMeasure } from '@/ui/present/present-measure';
import type { MeasureLabelPresentation } from '@/ui/present/present-measure';
import { reportControl } from '@/ui/present/present-report-sheet';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { MeasureRollCall } from '../components/measure-roll-call';
import { errorSentence, useRecordWords } from '../components/record-words';
import { ReportSheetHost } from '../components/report-sheet-host';
import type { MeasureViewModel } from '../view-models/measure.types';
import type { PublicPageChrome } from '../view-models/public-page.types';
import type { ItemFocus } from '../view-models/shared.types';
import { useMeasureViewModel } from '../view-models/use-measure-view-model';

type ReadyMeasure = Extract<MeasureViewModel, { status: 'ready' }>;

/** The ids of SCR-measures-slug. */
const MEASURE_TEST_IDS = {
  screen: 'measure.screen',
  screenRetry: 'measure.screen-retry',
  share: 'measure.share',
  header: 'measure.header',
  source: 'measure.source',
  versions: 'measure.versions',
  versionText: 'measure.version-text',
  methodLink: 'measure.method-link',
  labelItem: 'measure.label',
  underReview: 'measure.under-review',
  report: 'measure.report',
  rollCall: 'measure.roll-call',
  changes: 'measure.changes',
  change: 'measure.change',
  notFound: 'measure.not-found',
  notFoundAction: 'measure.not-found-action',
} as const;

const REPORT_SHEET_TEST_ID = 'record.report-sheet';
const LOADING_GROUPS = 5;

const PAGE: ViewStyle = {
  alignSelf: 'stretch',
  width: '100%',
  maxWidth: size.officeContent,
  paddingTop: space.x4,
  paddingBottom: space.x12,
};
const BLOCK: ViewStyle = { marginTop: space.x8 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const LOADING_GROUP: ViewStyle = { paddingVertical: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const APART: ViewStyle = { marginTop: space.x2 };
const ITEM: ViewStyle = { paddingVertical: space.x3 };
const SOURCE_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const SOURCE_LINE = { role: 'meta', tone: 'secondary' } as const;
const CONFIDENCE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x1,
  marginTop: space.x2,
};
const GIVES_WAY: ViewStyle = { flexShrink: 1 };
const CONTROL: ViewStyle = { alignItems: 'flex-start', marginTop: space.x3, marginLeft: -space.x2 };
const CARDS: ViewStyle = { gap: space.x2 };
const NOTE: ViewStyle = { marginTop: space.x4 };
// The versions table's columns: together as wide as the page's column, so the table fits where the
// column has its full width and stacks its fields where it has not. A date and
// what a version was read from wrap inside their cells, so no value is cut short, and on a phone
// the start of the last column shows at the table's edge. The widths grow with the reader's text.
const VERSION_WIDTH = size.target * 2 - space.x4;
const DATE_WIDTH = size.target * 3 + space.x6;
const BASIS_WIDTH = size.target * 3;
const VERSION_WIDTHS: Readonly<Record<'version' | 'date' | 'basis' | 'text', number>> = {
  version: VERSION_WIDTH,
  date: DATE_WIDTH,
  basis: BASIS_WIDTH,
  text: size.officeContent - VERSION_WIDTH - DATE_WIDTH - BASIS_WIDTH,
};
const CELL_WORDS: ViewStyle = { alignSelf: 'stretch', paddingVertical: space.x2 };
const VERSION_LINE = { role: 'body' } as const;
const LANDING = { tabIndex: -1 } as const;
const LANDING_STYLE: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Tells the public page's chrome that the screen has drawn its content, once. */
function usePublicPageReady(publicPage: PublicPageChrome | null): void {
  const told = useRef(false);
  useEffect(() => {
    if (publicPage === null || told.current) return;
    told.current = true;
    publicPage.onReady();
  }, [publicPage]);
}

/** Moves focus to `ref` once when `active` becomes true with the target mounted. */
function useLandOnce(ref: React.RefObject<HostInstance | null>, active: boolean): void {
  const landed = useRef(false);
  useEffect(() => {
    const target = ref.current;
    if (!active || landed.current || target === null) return;
    landed.current = true;
    const focusable: { focus?: () => void } = target;
    if (typeof focusable.focus === 'function') focusable.focus();
    const info: Partial<Pick<typeof AccessibilityInfo, 'sendAccessibilityEvent'>> =
      AccessibilityInfo;
    if (typeof info.sendAccessibilityEvent === 'function') {
      info.sendAccessibilityEvent(target, 'focus');
    }
  }, [ref, active]);
}

/** A report control drawn as a quiet small button, in whichever form it arrives. */
function ReportButton({
  control,
  testID,
}: {
  control: NonNullable<ReportControl>;
  testID: string;
}): JSX.Element {
  if ('disabled' in control) {
    return (
      <Button variant="quiet" size="sm" label={control.label} disabled={true} testID={testID} />
    );
  }
  return 'href' in control ? (
    <Button variant="quiet" size="sm" label={control.label} href={control.href} testID={testID} />
  ) : (
    <Button
      variant="quiet"
      size="sm"
      label={control.label}
      onPress={control.onPress}
      testID={testID}
    />
  );
}

/** The screen's frame under its bar. When ready, the measure's identifier is the level 1 heading. */
function Frame({
  plainTitle = false,
  offline = false,
  onShare = null,
  shareAnchor,
  children,
}: {
  plainTitle?: boolean;
  offline?: boolean;
  onShare?: (() => void) | null;
  /** What the menu of the share icon stands by. */
  shareAnchor?: RefObject<HostInstance | null>;
  children: ReactNode;
}): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.measure.title');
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
        ...(onShare === null
          ? {}
          : {
              action: {
                icon: 'share',
                label: t('common:ui.actions.share'),
                onPress: onShare,
                testID: MEASURE_TEST_IDS.share,
              },
              ...(shareAnchor === undefined ? {} : { actionRef: shareAnchor }),
            }),
      }}
      testID={MEASURE_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The page while the measure loads: a title block, then five groups of lines. */
function MeasureLoading(): JSX.Element {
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

/** One label on a measure: its topic, the version it came from, its quote and model provenance. */
function LabelItem({ label }: { label: MeasureLabelPresentation }): JSX.Element {
  const testID = `${MEASURE_TEST_IDS.labelItem}-${label.id}`;
  if (label.underReview !== null) {
    return (
      <View style={ITEM} testID={testID}>
        <Text role="label">{label.topic}</Text>
        <View style={APART}>
          <UnderReview text={label.underReview} testID={MEASURE_TEST_IDS.underReview} />
        </View>
      </View>
    );
  }
  return (
    <View style={ITEM} testID={testID}>
      <Text role="label">{label.topic}</Text>
      {label.fromVersion === null ? null : (
        <View style={UNDER}>
          <Text role="caption" tone="secondary">
            {label.fromVersion}
          </Text>
        </View>
      )}
      {label.effect === null ? null : (
        <View style={UNDER}>
          <Text role="body" selectable={true}>
            {label.effect}
          </Text>
        </View>
      )}
      {label.clean === null ? null : (
        <View style={UNDER}>
          <Text role="caption">{label.clean}</Text>
        </View>
      )}
      {label.cleanQuote === null ? null : (
        <View style={UNDER}>
          <Text role="caption" selectable={true}>
            {label.cleanQuote}
          </Text>
        </View>
      )}
      {label.quote === null ? null : (
        <View style={APART}>
          <Text role="body" selectable={true}>
            {label.quote}
          </Text>
          {label.quoteSource === null ? null : (
            <View style={UNDER}>
              <Text role="meta" tone="secondary">
                {label.quoteSource}
              </Text>
            </View>
          )}
        </View>
      )}
      {label.confidenceLine === null ? null : (
        <View style={CONFIDENCE}>
          <ConfidenceBadge kind="confidence" level="medium" />
          <View style={GIVES_WAY}>
            <Text role="meta" tone="secondary">
              {label.confidenceLine}
            </Text>
          </View>
        </View>
      )}
      {label.status === null ? null : (
        <View style={UNDER}>
          <Text role="caption">{label.status}</Text>
        </View>
      )}
      {label.made === null ? null : (
        <View style={UNDER}>
          <Text role="meta" tone="secondary">
            {label.made}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * The measure page itself: header, text versions table, labels with what each rests on, roll calls
 * with no member list, and the change log. No person is named anywhere.
 */
function MeasurePage({ vm }: { vm: ReadyMeasure }): JSX.Element {
  const { t, record, report: reportT, ctx } = useRecordWords();
  const { measure, focus, report, share, shareMenu, publicPage, methodHref } = vm.data;
  // A bill is no card: its page shares its link, from a menu.
  const sharesOpen = useSharesOpen();
  const shareAnchor = useRef<HostInstance>(null);
  const linkMenu: ComponentProps<typeof ShareMenu>['vm'] = {
    ...shareMenu,
    extraItems: [],
    onSelect: (id) => {
      if (id === 'shareLink' || id === 'copyLink') shareMenu.onSelect(id);
    },
  };
  usePublicPageReady(publicPage);

  const p = presentMeasure(measure, record, ctx);
  const theme = useTheme();
  const layout = useBreakpoint();
  const textGrowth = theme.textScale * layout.fontScale;
  const versionTarget = useLineTarget('body', 'text');
  const labelsFrame = useRef<ViewInstance>(null);
  const landsOnLabels = focus?.param === 'label';
  useLandOnce(labelsFrame, landsOnLabels);

  const labelReport = reportControl(
    report,
    measure.labels[0]?.reportTarget ?? null,
    measure.identifier,
    reportT,
    vm.stale,
  );

  return (
    <Frame plainTitle={true} offline={vm.stale} onShare={share} shareAnchor={shareAnchor}>
      <View style={PAGE}>
        <View testID={MEASURE_TEST_IDS.header}>
          <Text role="title" heading={1}>
            {p.header.identifier}
          </Text>
          <View style={APART}>
            <Text role="body" selectable={true}>
              {p.header.title}
            </Text>
          </View>
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {p.header.body}
            </Text>
          </View>
          {p.header.session === null ? null : (
            <View style={UNDER}>
              <Text role="caption" tone="secondary">
                {p.header.session}
              </Text>
            </View>
          )}
          {p.header.source === null ? null : (
            <View style={UNDER}>
              <Link
                external={true}
                href={p.header.source.url}
                row={SOURCE_ROW}
                line={SOURCE_LINE}
                testID={MEASURE_TEST_IDS.source}
              >
                {p.header.source.label}
              </Link>
            </View>
          )}
        </View>

        <View style={BLOCK}>
          <SectionHeader label={t('record:ui.measure.versions')} level={2} />
          <View style={APART}>
            <Table
              reflow={true}
              caption={p.versions.caption}
              columns={p.versions.columns.map((column) => ({
                ...column,
                singleLine: column.id === 'version',
                width: Math.round(VERSION_WIDTHS[column.id] * textGrowth),
              }))}
              rows={p.versions.rows.map((row) => {
                // The code names the row for a screen reader, so it stays a value of the table.
                const version: DisplayValue = { text: row.code, about: false };
                // A date nobody knows is the table's own unknown tag.
                const date: DisplayValue | ReactElement =
                  row.date.text === null || row.date.about ? (
                    row.date
                  ) : (
                    <View style={CELL_WORDS}>
                      <Text role="body">{row.date.text}</Text>
                    </View>
                  );
                const basis = (
                  <View style={CELL_WORDS}>
                    <Text role="body">{row.basis}</Text>
                  </View>
                );
                const textCell: DisplayValue | ReactElement =
                  row.text === null ? (
                    { text: null, about: false }
                  ) : (
                    <View style={CELL_WORDS}>
                      <Link
                        external={true}
                        href={row.text.url}
                        line={VERSION_LINE}
                        drawn={versionTarget}
                        testID={`${MEASURE_TEST_IDS.versionText}-${row.id}`}
                      >
                        {row.text.label}
                      </Link>
                    </View>
                  );
                return {
                  id: row.id,
                  cells: { version, date, basis, text: textCell },
                };
              })}
              testID={MEASURE_TEST_IDS.versions}
            />
          </View>
        </View>

        <View
          ref={labelsFrame}
          style={landsOnLabels ? [BLOCK, LANDING_STYLE] : BLOCK}
          {...(landsOnLabels ? LANDING : {})}
        >
          <SectionHeader
            label={t('record:ui.measure.labels')}
            level={2}
            trailing={
              <View style={QUIET_EDGE}>
                <Button
                  variant="quiet"
                  size="sm"
                  label={t('record:ui.section.method')}
                  href={methodHref}
                  testID={MEASURE_TEST_IDS.methodLink}
                />
              </View>
            }
          />
          <View style={CARDS}>
            {p.labels.map((label) => (
              <RowsCard key={label.id}>
                <LabelItem label={label} />
              </RowsCard>
            ))}
          </View>
          {labelReport === null ? null : (
            <View style={CONTROL}>
              <ReportButton control={labelReport} testID={MEASURE_TEST_IDS.report} />
            </View>
          )}
        </View>

        <View style={BLOCK}>
          <SectionHeader label={t('record:ui.measure.rollCalls')} level={2} />
          {p.rollCalls.length === 0 ? (
            <View style={APART}>
              <Text role="caption" tone="secondary">
                {t('record:ui.measure.noRollCalls')}
              </Text>
            </View>
          ) : (
            <View style={CARDS}>
              {p.rollCalls.map((roll, index) => (
                <RowsCard key={roll.id}>
                  <MeasureRollCall
                    {...roll}
                    testID={`${MEASURE_TEST_IDS.rollCall}-${String(index)}`}
                  />
                </RowsCard>
              ))}
            </View>
          )}
        </View>

        <View style={BLOCK} testID={MEASURE_TEST_IDS.changes}>
          <SectionHeader label={t('record:ui.measure.changes')} level={2} />
          {p.changes.length === 0 ? (
            <View style={APART}>
              <Text role="caption" tone="secondary">
                {t('record:ui.measure.noChanges')}
              </Text>
            </View>
          ) : (
            <RowsCard>
              {p.changes.map((change, index) => (
                <LabelChangeRow
                  key={index}
                  {...change}
                  testID={`${MEASURE_TEST_IDS.change}-${String(index)}`}
                />
              ))}
            </RowsCard>
          )}
        </View>

        {p.dropped === 0 ? null : (
          <View style={NOTE}>
            <Notice kind="info" text={t('record:ui.newerLines')} />
          </View>
        )}
      </View>
      <ReportSheetHost flow={report} testID={REPORT_SHEET_TEST_ID} />
      {sharesOpen ? <ShareMenu vm={linkMenu} anchor={shareAnchor} /> : null}
    </Frame>
  );
}

function MeasureStates({ vm }: { vm: MeasureViewModel }): JSX.Element {
  const { t } = useRecordWords();
  switch (vm.status) {
    case 'loading':
      return <MeasureLoading />;
    case 'notFound':
      return (
        <Frame>
          <View style={STATE}>
            <EmptyState
              kind="empty"
              art="chair"
              title={t('record:ui.notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                testID: MEASURE_TEST_IDS.notFoundAction,
              }}
              testID={MEASURE_TEST_IDS.notFound}
            />
          </View>
        </Frame>
      );
    case 'error':
      return (
        <Frame>
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: MEASURE_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'offline':
      return (
        <Frame>
          <View style={STATE}>
            <EmptyState
              art="chair"
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: MEASURE_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready':
      return <MeasurePage vm={vm} />;
    default:
      return assertNever(vm);
  }
}

/** SCR-measures-slug: a measure's versions, labels, roll calls and changes, all of its states one visit. */
export function MeasureScreenView({ vm }: { vm: MeasureViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <MeasureStates vm={vm} />
    </ScreenVisit>
  );
}

export function MeasureScreen(props: { slug: string; focus: ItemFocus }): JSX.Element {
  const { t } = useRecordWords();
  const vm = useMeasureViewModel(props);
  const title =
    vm.status === 'ready'
      ? measurePageMeta(
          { identifier: vm.data.measure.identifier, path: `/measures/${props.slug}` },
          t,
          '',
        ).title
      : t('common:documentTitle', { title: t('record:ui.measure.title') });
  return (
    <>
      <head.Title>{title}</head.Title>
      <MeasureScreenView vm={vm} />
    </>
  );
}
