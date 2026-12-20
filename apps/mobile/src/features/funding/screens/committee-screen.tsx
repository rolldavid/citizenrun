import { assertNever, committeePageMeta, typeRoles } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { ItemFocus } from '@/features/record';
import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { CommitteeFacts } from '@/ui/components/committee-facts';
import { CommitteeHeader } from '@/ui/components/committee-header';
import { CommitteeTotals } from '@/ui/components/committee-totals';
import { FactRow } from '@/ui/components/fact-row';
import { LabelChangeRow } from '@/ui/components/label-change-row';
import { Link } from '@/ui/components/link';
import { ReceiptLinks } from '@/ui/components/receipt-links';
import { Rule } from '@/ui/components/rule';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import type { DisplayValue } from '@/ui/display-value';
import { presentCommittee, presentCommitteeTopics } from '@/ui/present/present-committee';
import { reportControl } from '@/ui/present/present-report-sheet';
import { space } from '@/ui/tokens';

import { CommitteeTopics } from '../components/committee-topics';
import { COMMITTEE_TEST_IDS, REPORT_SHEET_TEST_ID } from '../components/funding-ids';
import { useFundingWords } from '../components/funding-words';
import { LANDING, LANDING_STYLE, useLandOnce } from '../components/land-once';
import { usePublicPageReady } from '../components/public-page';
import { ReportSheetHost } from '../components/report-sheet-host';
import { PageFailed, PageNotFound, PageOffline } from '../components/screen-states';
import type { CommitteeViewModel } from '../view-models/committee.types';
import { COMMITTEE_TEST_IDS as TOPIC_TEST_IDS } from '../view-models/test-ids';
import { useCommitteeViewModel } from '../view-models/use-committee-view-model';

type ReadyCommittee = Extract<CommitteeViewModel, { status: 'ready' }>;

/** The groups of lines the page shows while it loads. */
const LOADING_GROUPS = 6;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const BLOCK: ViewStyle = { marginTop: space.x8 };
const LOADING_GROUP: ViewStyle = { paddingVertical: space.x3 };
const UNDER_ROW: ViewStyle = { paddingBottom: space.x2 };
const ENTRY: ViewStyle = { paddingVertical: space.x3 };
const ENTRY_LINE: ViewStyle = { marginTop: space.x1 };
const NOTE: ViewStyle = { marginTop: space.x2 };
// The button keeps its own width, at the column's left.
const CONTROL: ViewStyle = { alignItems: 'flex-start' };

/** Out of a screen reader's way: the loading blocks after the first, which say nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

const TOTALS_TEST_IDS = {
  reported: COMMITTEE_TEST_IDS.totalsReported,
  shown: COMMITTEE_TEST_IDS.totalsShown,
  reach: COMMITTEE_TEST_IDS.reach,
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

/**
 * The page itself: what the committee registered as, the topic lists it is on with the basis of
 * each, what its own filings and words say, what it reported and what the app shows of it, each as
 * it was sent. It names no person: every row here is
 * about the committee, and the only pages it leads to are other committees' and the official ones.
 */
function CommitteePage({ vm }: { vm: ReadyCommittee }): JSX.Element {
  const { t, funding, report: reportT, ctx } = useFundingWords();
  const { committee, focus, report, publicPage, onOpenLink, topicListHref } = vm.data;
  usePublicPageReady(publicPage);
  const page = presentCommittee(committee, funding, ctx, {
    onOpenLink,
    factReport: (fact) =>
      reportControl(report, fact.reportTarget, committee.name, reportT, vm.stale),
  });
  // The topic lists the committee is on. A report on one names the topic: the page names the committee.
  const topics = presentCommitteeTopics(committee.topics, funding, {
    topicListHref,
    topicReport: (topic) =>
      reportControl(report, topic.reportTarget, topic.topicName, reportT, vm.stale),
  });
  const ownReport = reportControl(
    report,
    committee.reportTarget,
    committee.name,
    reportT,
    vm.stale,
  );

  // A link into the page lands once, on the block that holds what it names; an item the page does
  // not have lands nowhere.
  const factsFrame = useRef<ViewInstance>(null);
  const reportFrame = useRef<ViewInstance>(null);
  const landsOnFacts =
    focus?.param === 'fact' &&
    page.facts !== null &&
    committee.facts.some((fact) => fact.reportTarget?.targetKey === focus.value);
  const landsOnReport = focus?.param === 'platform' && ownReport !== null;
  useLandOnce(factsFrame, landsOnFacts);
  useLandOnce(reportFrame, landsOnReport);
  // A link that names a topic lands on that topic's entry; a topic the committee is not on, nowhere.
  const topicPlace =
    focus?.param === 'topic'
      ? committee.topics.findIndex((topic) => topic.issueId === focus.value)
      : -1;
  const dropped = page.dropped + (topics?.dropped ?? 0);

  const { transfers, status, registrant, changes } = page;
  return (
    <Frame plainTitle={true} offline={vm.stale}>
      <View style={PAGE}>
        <CommitteeHeader {...page.header} testID={COMMITTEE_TEST_IDS.header} />

        <View style={BLOCK} testID={COMMITTEE_TEST_IDS.kind}>
          <SectionHeader label={page.kind.title} />
          {page.kind.rows.map((row) => (
            <View key={row.label}>
              <FactRow label={row.label} value={row.value} />
              {row.caption === null ? null : (
                <View style={UNDER_ROW}>
                  <Text role="caption" tone="secondary">
                    {row.caption}
                  </Text>
                </View>
              )}
            </View>
          ))}
        </View>

        {topics === null ? null : (
          <View style={BLOCK}>
            <CommitteeTopics
              title={topics.title}
              entries={topics.entries}
              landing={topicPlace < 0 ? null : topicPlace}
              testID={TOPIC_TEST_IDS.topics}
            />
          </View>
        )}

        {page.facts === null ? null : (
          <View
            ref={factsFrame}
            style={landsOnFacts ? [BLOCK, LANDING_STYLE] : BLOCK}
            {...(landsOnFacts ? LANDING : {})}
          >
            <CommitteeFacts
              {...page.facts}
              itemTestID={COMMITTEE_TEST_IDS.fact}
              testID={COMMITTEE_TEST_IDS.facts}
            />
          </View>
        )}

        <View style={BLOCK}>
          <CommitteeTotals
            {...page.totals}
            partTestIDs={TOTALS_TEST_IDS}
            testID={COMMITTEE_TEST_IDS.totals}
          />
        </View>

        {transfers === null ? null : (
          <View style={BLOCK}>
            <SectionHeader label={transfers.title} />
            <Table
              caption={transfers.caption}
              columns={transfers.columns}
              rows={transfers.rows.map((row, index) => {
                const period: DisplayValue = { text: row.period, about: false };
                const amount: DisplayValue = { text: row.amount, about: false };
                const { href } = row.to;
                // The other committee's name stands whole, as a link where it has a page.
                const to: ReactElement =
                  href === null ? (
                    <Text role="body">{row.to.label}</Text>
                  ) : (
                    <Text role="body">
                      <Link
                        href={href}
                        testID={`${COMMITTEE_TEST_IDS.transferLink}-${String(index)}`}
                      >
                        {row.to.label}
                      </Link>
                    </Text>
                  );
                return { id: row.id, cells: { period, to, amount } };
              })}
              testID={COMMITTEE_TEST_IDS.transfers}
            />
          </View>
        )}

        <View style={BLOCK} testID={COMMITTEE_TEST_IDS.status}>
          <SectionHeader label={status.title} />
          <View role="list">
            {status.entries.map((entry, index) => (
              <View key={entry.period} role="listitem">
                {index === 0 ? null : <Rule variant="soft" />}
                <View style={ENTRY}>
                  <Text role="label">{entry.period}</Text>
                  {entry.lines.map((line) => (
                    <View key={line} style={ENTRY_LINE}>
                      <Text role="body">{line}</Text>
                    </View>
                  ))}
                  {entry.filerAsOf === null ? null : (
                    <View style={ENTRY_LINE}>
                      <Text role="caption" tone="secondary">
                        {entry.filerAsOf}
                      </Text>
                    </View>
                  )}
                  {entry.notShown === null ? null : (
                    <View style={ENTRY_LINE}>
                      <Text role="body">{entry.notShown}</Text>
                    </View>
                  )}
                </View>
              </View>
            ))}
          </View>
        </View>

        {registrant === null ? null : (
          <View style={BLOCK} testID={registrant.testID}>
            <SectionHeader label={registrant.title} />
            {registrant.rows.map((row) => (
              <FactRow key={row.testID} {...row} />
            ))}
          </View>
        )}

        {page.links.links.length === 0 ? null : (
          <View style={BLOCK} testID={COMMITTEE_TEST_IDS.links}>
            <ReceiptLinks {...page.links} testID={COMMITTEE_TEST_IDS.links} />
          </View>
        )}

        <View style={BLOCK} testID={COMMITTEE_TEST_IDS.changes}>
          <SectionHeader label={changes.title} />
          {changes.rows.map((row, index) => (
            <View key={index}>
              {index === 0 ? null : <Rule variant="soft" />}
              <LabelChangeRow {...row} testID={`${COMMITTEE_TEST_IDS.change}-${String(index)}`} />
            </View>
          ))}
          {changes.empty === null ? null : (
            <Text role="caption" tone="secondary">
              {changes.empty}
            </Text>
          )}
        </View>

        {dropped === 0 ? null : (
          <View style={NOTE}>
            <Text role="caption" tone="secondary">
              {t('funding:ui.newerLines')}
            </Text>
          </View>
        )}

        {ownReport === null ? null : (
          <View
            ref={reportFrame}
            style={landsOnReport ? [BLOCK, CONTROL, LANDING_STYLE] : [BLOCK, CONTROL]}
            {...(landsOnReport ? LANDING : {})}
          >
            {'disabled' in ownReport ? (
              <Button
                variant="secondary"
                label={ownReport.label}
                disabled={true}
                testID={COMMITTEE_TEST_IDS.report}
              />
            ) : 'href' in ownReport ? (
              <Button
                variant="secondary"
                label={ownReport.label}
                href={ownReport.href}
                testID={COMMITTEE_TEST_IDS.report}
              />
            ) : (
              <Button
                variant="secondary"
                label={ownReport.label}
                onPress={ownReport.onPress}
                testID={COMMITTEE_TEST_IDS.report}
              />
            )}
          </View>
        )}
      </View>
      <ReportSheetHost flow={report} testID={REPORT_SHEET_TEST_ID} />
    </Frame>
  );
}

function CommitteeStates({ vm }: { vm: CommitteeViewModel }): JSX.Element {
  switch (vm.status) {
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
            code={vm.code}
            onRetry={vm.onRetry}
            retryTestID={COMMITTEE_TEST_IDS.screenRetry}
          />
        </Frame>
      );
    case 'offline':
      return (
        <Frame>
          <PageOffline onRetry={vm.onRetry} retryTestID={COMMITTEE_TEST_IDS.screenRetry} />
        </Frame>
      );
    case 'ready':
      return <CommitteePage vm={vm} />;
    default:
      return assertNever(vm);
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
