import type { RecordVoteRow } from '@citizenrun/shared';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { FamilyLines } from '@/ui/components/family-lines';
import { LargerBills } from '@/ui/components/larger-bills';
import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { OwnWords } from '@/ui/components/own-words';
import { RecordFooters } from '@/ui/components/record-footers';
import { ReplyBlock } from '@/ui/components/reply-block';
import { Rule } from '@/ui/components/rule';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Select } from '@/ui/components/select';
import { Tabs } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { TopicMoneyLine } from '@/ui/components/topic-money-line';
import { VoteRow } from '@/ui/components/vote-row';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import type { ReportControl } from '@/ui/present/present-funding';
import { presentLines } from '@/ui/present/present-line';
import {
  familyBodyName,
  presentFamilyLines,
  presentOwnWords,
  presentReplyBlock,
  presentTopicMoneyLine,
  presentVoteRow,
  presentVoteRowDetail,
  recordBodyNames,
} from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { size, space } from '@/ui/tokens';

import { initialBody, initialGroup, voteFocusStep } from '../view-models/record-issue.build';

import { usePublicPageReady } from './public-page';
import { QuoteHistorySheet } from './quote-history-sheet';
import { COLUMN, ISSUE_TEST_IDS, PART } from './record-issue-parts';
import type { ReadyIssue, RequestedGroup, VoteGroup } from './record-issue-parts';
import { useRecordWords } from './record-words';
import { ReplyEditorHost } from './reply-editor-host';
import { ReportSheetHost } from './report-sheet-host';

// What the screen draws once the topic has answered. It loads it on demand, by
// './record-issue-page-loader' (D-448).

const REPORT_SHEET_TEST_ID = 'record.report-sheet';
/** The body control stays a segmented control up to this many bodies with short names. */
const SEGMENTED_MAX_BODIES = 4;
const CONTROL_LABEL_MAX = 14; // 06a C-SegmentedControl
// A vote's receipt row reaches a step past the column at each side, and a list clips at its own
// edge. So the list stands that step wider than the column, and each of its parts keeps the
// column's edge with the same step inside.
const REACH = space.x2;
const LIST_REACH: ViewStyle = { flex: 1, marginHorizontal: -REACH };
const IN_LIST: ViewStyle = {
  ...COLUMN,
  maxWidth: size.officeContent + 2 * REACH,
  paddingHorizontal: REACH,
};
const HEADER: ViewStyle = {
  ...IN_LIST,
  paddingTop: space.x4,
  paddingBottom: space.x3,
};
const PERSON_LINK: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
};
// The rule between two rows: the list leaves its row gap above it, and it keeps as much below.
const ROW_RULE: ViewStyle = { marginBottom: space.x2 };
const MONEY_RULE: ViewStyle = { marginBottom: space.x4 };
const CONTROL_ROW: ViewStyle = { alignItems: 'flex-start', marginTop: space.x4 };
const TABS_ROW: ViewStyle = { marginTop: space.x4 };
const EMPTY_GROUP: ViewStyle = { marginTop: space.x4 };
const FOOTERS: ViewStyle = {
  ...IN_LIST,
  paddingTop: space.x6,
  paddingBottom: space.x12,
};
const LANDING = { tabIndex: -1 } as const;
const LANDING_STYLE: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** Moves focus to `ref` once when `active` is true with the view mounted. */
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

/** A report control that closes the vote detail before opening the report sheet: one overlay at a time. */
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

/**
 * The votes screen itself: the person's link, the topic's counts, own words, reply and topic line
 * above the votes they count, then the body control (when two or more bodies show), the Votes /
 * Larger bills tabs, the newest-first rows and the fixed footers.
 */
export function RecordIssuePage({
  vm,
  requestedBody,
  requestedGroup,
}: {
  vm: ReadyIssue;
  requestedBody: string | null;
  requestedGroup: RequestedGroup;
}): JSX.Element {
  const { t, record: recordT, report: reportT, ctx } = useRecordWords();
  const { stale, refreshing } = vm;
  const {
    person,
    topic,
    bodies,
    bodyKey,
    group,
    votes,
    footers,
    measureHref,
    section,
    focus,
    publicPage,
    onRefresh,
  } = vm.data;
  usePublicPageReady(publicPage);
  const { onSelectBody, onSelectGroup, linkedVoteIndex, voteTarget, scrollToVote } = useLinkedVote(
    vm,
    requestedBody,
    requestedGroup,
  );

  const [detail, setDetail] = useState<{ key: string; open: boolean } | null>(null);
  const closeDetail = (): void => {
    setDetail((current) => (current === null ? null : { ...current, open: false }));
  };

  const familyFrame = useRef<ViewInstance>(null);
  const quoteFrame = useRef<ViewInstance>(null);
  const moneyLineFrame = useRef<ViewInstance>(null);

  const bodyNames = useMemo(() => recordBodyNames(bodies), [bodies]);

  // Present header pieces once so dropped counts reach the list's footers.
  const families = topic.families.map((claim, index) => {
    const presented = presentFamilyLines(claim, recordT, ctx, {
      bodyName: familyBodyName(claim, bodyNames),
      report: reportControl(section.report, claim.reportTarget, topic.topicName, reportT, stale),
      testID: `${ISSUE_TEST_IDS.family}-${String(index)}`,
    });
    const focusedFamily =
      focus?.param === 'family' &&
      focus.value === claim.familyId &&
      (bodies.length <= 1 || bodyKey === null || claim.bodyKey === bodyKey);
    return { claim, props: presented.props, dropped: presented.dropped, focused: focusedFamily };
  });

  const larger = presentLines(topic.lines, recordT);

  const ownWords =
    topic.ownWords === null
      ? null
      : presentOwnWords(topic.ownWords, recordT, ctx, {
          onOpenHistory: () => {
            section.quoteHistory.onOpen(topic.issueId);
          },
          report: reportControl(
            section.report,
            topic.ownWords.reportTarget,
            topic.topicName,
            reportT,
            stale,
          ),
          onOpen: section.onOpenLink,
          testID: ISSUE_TEST_IDS.quote,
        });

  const replyProps =
    topic.reply === null
      ? null
      : (() => {
          const presented = presentReplyBlock(topic.reply, section.personName, recordT, ctx, {
            onEdit:
              section.reply === null
                ? null
                : () => {
                    section.reply?.onOpen(topic.issueId);
                  },
            testID: ISSUE_TEST_IDS.reply,
          });
          if (stale && presented.edit !== null) {
            return {
              ...presented,
              edit: { label: t('common:states.offlineAction'), disabled: true as const },
            };
          }
          return presented;
        })();

  const moneyLine = presentTopicMoneyLine(topic, section.personName, recordT, {
    fundingHref: section.fundingHref,
    topicListHref: section.topicListHref,
    report: reportControl(section.report, topic.reportTarget, topic.topicName, reportT, stale),
    testID: ISSUE_TEST_IDS.moneyLine,
  });
  const hasMoneyLine = moneyLine !== null && moneyLine.props.line !== '';

  const footerLines = presentLines(footers, recordT);

  const landsOnFamily = families.some((item) => item.focused);
  const landsOnQuote =
    focus?.param === 'quote' &&
    topic.ownWords !== null &&
    focus.value === topic.ownWords.reportTarget.targetKey;
  const landsOnMoneyLine = focus?.param === 'topicLine' && hasMoneyLine;

  useLandOnce(familyFrame, landsOnFamily);
  useLandOnce(quoteFrame, landsOnQuote);
  useLandOnce(moneyLineFrame, landsOnMoneyLine);

  const presentedRowEntries = votes.items.map((row, index) =>
    presentVoteRow(row, recordT, ctx, {
      onOpenReceipt: () => {
        setDetail({ key: row.rollCallKey, open: true });
      },
      focused: index === linkedVoteIndex,
      testID: `${ISSUE_TEST_IDS.vote}-${String(index)}`,
      sourceTestID: `${ISSUE_TEST_IDS.voteSource}-${String(index)}`,
    }),
  );
  const presentedRows = presentedRowEntries.map((entry) => entry.props);

  const dropped =
    families.reduce((sum, item) => sum + item.dropped, 0) +
    larger.dropped +
    (ownWords?.dropped ?? 0) +
    (moneyLine?.dropped ?? 0) +
    footerLines.dropped +
    presentedRowEntries.reduce((sum, item) => sum + item.dropped, 0);

  const tabs = [
    { id: 'votes', label: t('record:ui.votes.tabVotes') },
    ...(topic.largerCount >= 1 ? [{ id: 'larger', label: t('record:ui.votes.tabLarger') }] : []),
  ];

  const bodyOptions = bodies.map((b) => ({ value: b.bodyKey, label: b.name }));
  const useSegmented =
    bodies.length <= SEGMENTED_MAX_BODIES &&
    bodies.every((b) => b.name.length <= CONTROL_LABEL_MAX);

  const header = (
    <View style={HEADER}>
      {scrollToVote ? (
        <Suspense fallback={null}>
          <ScrollToVote index={linkedVoteIndex} />
        </Suspense>
      ) : null}
      <View style={PERSON_LINK}>
        <Text role="caption" tone="secondary">
          <Link href={person.href} testID={ISSUE_TEST_IDS.person}>
            {person.name}
          </Link>
        </Text>
      </View>

      {families.map(({ claim, props, focused }) =>
        props.lines.length === 0 ? null : (
          <View
            key={`${claim.bodyKey}:${claim.familyId}`}
            ref={focused ? familyFrame : undefined}
            style={focused ? [PART, LANDING_STYLE] : PART}
            {...(focused ? LANDING : {})}
          >
            <FamilyLines {...props} />
          </View>
        ),
      )}

      {larger.texts.length === 0 ? null : (
        <View style={PART} testID={ISSUE_TEST_IDS.larger}>
          <LargerBills lines={larger.texts} />
        </View>
      )}

      {ownWords === null ||
      (ownWords.props.line === null && ownWords.props.underReview === null) ? null : (
        <View
          ref={landsOnQuote ? quoteFrame : undefined}
          style={landsOnQuote ? [PART, LANDING_STYLE] : PART}
          {...(landsOnQuote ? LANDING : {})}
        >
          <OwnWords {...ownWords.props} />
        </View>
      )}

      {replyProps !== null ? (
        <View style={PART}>
          <ReplyBlock {...replyProps} />
        </View>
      ) : section.reply !== null ? (
        <View style={CONTROL_ROW}>
          {stale ? (
            <Button
              variant="quiet"
              size="sm"
              label={t('common:states.offlineAction')}
              disabled={true}
              testID={ISSUE_TEST_IDS.replyEdit}
            />
          ) : (
            <Button
              variant="quiet"
              size="sm"
              label={t('record:ui.reply.add')}
              onPress={() => {
                section.reply?.onOpen(topic.issueId);
              }}
              testID={ISSUE_TEST_IDS.replyEdit}
            />
          )}
        </View>
      ) : null}

      {hasMoneyLine ? (
        <View
          ref={landsOnMoneyLine ? moneyLineFrame : undefined}
          style={landsOnMoneyLine ? [PART, LANDING_STYLE] : PART}
          {...(landsOnMoneyLine ? LANDING : {})}
        >
          <View style={MONEY_RULE}>
            <Rule variant="soft" />
          </View>
          <TopicMoneyLine {...moneyLine.props} />
        </View>
      ) : null}

      {bodyNames.several && bodyKey !== null ? (
        <View style={PART}>
          {useSegmented ? (
            <SegmentedControl
              label={t('record:ui.screen.title')}
              value={bodyKey}
              options={bodyOptions}
              onChange={onSelectBody}
              testID={ISSUE_TEST_IDS.body}
            />
          ) : (
            <Select
              label={t('record:ui.screen.title')}
              placeholder={t('record:ui.screen.title')}
              value={bodyKey}
              options={bodyOptions}
              onChange={onSelectBody}
              testID={ISSUE_TEST_IDS.body}
            />
          )}
        </View>
      ) : null}

      <View style={TABS_ROW}>
        <Tabs
          label={topic.topicName}
          tabs={tabs}
          active={group}
          onChange={(id) => {
            onSelectGroup(id === 'larger' ? 'larger' : 'votes');
          }}
          testID={ISSUE_TEST_IDS.tabs}
        />
      </View>

      {votes.items.length === 0 && votes.status === 'end' ? (
        <View style={EMPTY_GROUP}>
          <Text role="body" testID={ISSUE_TEST_IDS.none}>
            {t('record:ui.votes.none')}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const end = (
    <View style={FOOTERS}>
      <RecordFooters
        lines={footerLines.texts}
        links={[
          { label: t('record:ui.footer.method'), href: section.methodHref },
          { label: t('record:ui.footer.coverage'), href: section.coverageHref },
        ]}
        note={dropped > 0 ? t('record:ui.newerLines') : null}
        testID={ISSUE_TEST_IDS.footers}
      />
    </View>
  );

  const activeRow: RecordVoteRow | null =
    detail === null ? null : (votes.items.find((row) => row.rollCallKey === detail.key) ?? null);
  const detailProps =
    activeRow === null || detail === null
      ? null
      : presentVoteRowDetail(activeRow, recordT, ctx, {
          open: detail.open,
          onClose: closeDetail,
          onOpenLink: section.onOpenLink,
          measureHref: measureHref(activeRow.measure.slug),
          reports: {
            vote: afterClosing(
              reportControl(
                section.report,
                activeRow.reportTargets.find((target) => target.targetType === 'member_vote') ??
                  null,
                activeRow.measure.identifier,
                reportT,
                stale,
              ),
              closeDetail,
            ),
            label: afterClosing(
              reportControl(
                section.report,
                activeRow.reportTargets.find((target) => target.targetType === 'measure_label') ??
                  null,
                activeRow.measure.identifier,
                reportT,
                stale,
              ),
              closeDetail,
            ),
          },
          signedIn: section.report.signedIn,
          supportHref: section.report.supportHref,
          share:
            section.share === null
              ? null
              : {
                  label: t('common:ui.actions.share'),
                  onPress: () => {
                    closeDetail();
                    section.share?.onShare(activeRow.itemUrl);
                  },
                },
          testID: ISSUE_TEST_IDS.voteDetail,
        });

  const historyFocusKey =
    focus?.param === 'quote' && focus.value !== topic.ownWords?.reportTarget.targetKey
      ? focus.value
      : null;

  return (
    <>
      <View style={LIST_REACH}>
        <List
          items={votes.items}
          renderItem={(_row, index) => {
            const props = presentedRows[index];
            return props === undefined ? (
              <View />
            ) : (
              <View style={IN_LIST} {...(props.focused ? voteTarget : {})}>
                {index === 0 ? null : (
                  <View style={ROW_RULE}>
                    <Rule variant="soft" />
                  </View>
                )}
                <VoteRow {...props} />
              </View>
            );
          }}
          keyOf={(row) => row.rollCallKey}
          typeOf={(row) => row.group}
          header={header}
          separator="soft"
          // The topic is already visible. Load rows below it so the control keeps focus.
          status={votes.status === 'loading' ? 'loadingMore' : votes.status}
          loadingShape="plainRow"
          inset={REACH}
          end={end}
          onEndReached={votes.onEndReached}
          onRetryMore={votes.onRetryMore}
          onRefresh={onRefresh}
          refreshing={refreshing}
          testID={ISSUE_TEST_IDS.list}
        />
      </View>
      {detailProps === null ? null : <VoteRowDetail {...detailProps} />}
      <QuoteHistorySheet
        history={section.quoteHistory}
        topicName={topic.topicName}
        report={section.report}
        offline={stale}
        focusKey={historyFocusKey}
        onOpenLink={section.onOpenLink}
      />
      <ReplyEditorHost
        state={section.reply}
        topicName={() => topic.topicName}
        hasReply={topic.reply !== null}
      />
      <ReportSheetHost flow={section.report} testID={REPORT_SHEET_TEST_ID} />
    </>
  );
}

// The header stays mounted even when the linked row lies outside the list's render window.
// Only load the scroll helper if the row couldn't take focus on its own.
const ScrollToVote = lazy(async () => {
  const { useFlashListContext } = await import('@shopify/flash-list');
  function ScrollToVoteIndex({ index }: { index: number }): null {
    const list = useFlashListContext<RecordVoteRow>();
    useEffect(() => {
      const ref = list?.getRef();
      if (!ref) return;
      let frame = 0;
      const scroll = (): void => {
        if (ref.getLayout(index) === undefined) {
          frame = requestAnimationFrame(scroll);
          return;
        }
        void ref.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
      };
      scroll();
      return () => {
        cancelAnimationFrame(frame);
      };
    }, [index, list]);
    return null;
  }
  return { default: ScrollToVoteIndex };
});

/** A vote URL names no body. Search the groups of each shown body until the row is found. */
function useLinkedVote(
  { data, refreshing }: ReadyIssue,
  requestedBody: string | null,
  requestedGroup: RequestedGroup,
): Pick<ReadyIssue['data'], 'onSelectBody' | 'onSelectGroup'> & {
  linkedVoteIndex: number;
  voteTarget: {
    ref: React.RefObject<ViewInstance | null>;
    onFocus: () => void;
    onBlur: () => void;
  };
  scrollToVote: boolean;
} {
  const { focus, bodies, group, topic, votes, onSelectBody, onSelectGroup } = data;
  const bodyKey = data.bodyKey ?? bodies[0]?.bodyKey;
  const voteKey = focus?.param === 'vote' ? focus.value : null;
  const search = useRef<{
    key: string;
    tried: Record<VoteGroup, Set<string>>;
    done: boolean;
  } | null>(null);

  // Both the roster and the selected page can replace a cached match. A recycled
  // cell mounting or disappearing says nothing about whether its vote took focus.
  const [landing, setLanding] = useState<{
    key: string;
    phase: 'scroll' | 'focused' | 'dismissed';
  } | null>(null);
  const phase = landing?.key === voteKey ? landing.phase : null;
  const linkedVoteIndex =
    voteKey === null ||
    phase === 'dismissed' ||
    refreshing ||
    votes.status === 'loading' ||
    votes.status === 'loadingMore'
      ? -1
      : votes.items.findIndex(
          (row) =>
            row.rollCallKey === voteKey && (data.bodyKey === null || row.bodyKey === bodyKey),
        );
  // Keep the live row focusable. A later refresh or a manual selection must not
  // move focus back from the reader's new location.
  if (voteKey !== null && phase === 'focused' && linkedVoteIndex < 0) {
    setLanding({ key: voteKey, phase: 'dismissed' });
  }
  const voteFrame = useRef<ViewInstance>(null);
  const dismiss = (): void => {
    if (linkedVoteIndex >= 0 && voteKey !== null) {
      setLanding({ key: voteKey, phase: 'dismissed' });
    }
  };
  const onVoteFocus = useCallback(() => {
    const frame = voteFrame.current;
    if (voteKey === null || frame === null) return;
    requestAnimationFrame(() => {
      if (voteFrame.current !== frame || search.current?.key !== voteKey) return;
      if ('isConnected' in frame && !frame.isConnected) return;
      search.current.done = true;
      setLanding({ key: voteKey, phase: 'focused' });
    });
  }, [voteKey]);

  useEffect(() => {
    if (linkedVoteIndex < 0 || voteKey === null || phase !== null) return;
    const frame = requestAnimationFrame(() => {
      setLanding((previous) =>
        previous?.key === voteKey ? previous : { key: voteKey, phase: 'scroll' },
      );
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [linkedVoteIndex, voteKey, phase]);

  useEffect(() => {
    if (voteKey === null || bodyKey === undefined) {
      search.current = null;
      return;
    }
    if (search.current?.key !== voteKey) {
      search.current = {
        key: voteKey,
        tried: { votes: new Set(), larger: new Set() },
        done: false,
      };
    }
    const current = search.current;
    if (current.done) return;
    const step = voteFocusStep({
      rollCallKey: voteKey,
      group,
      groupFromUrl: requestedGroup !== null,
      largerCount: topic.largerCount,
      rows: votes.items,
      status: votes.status,
      triedLarger: current.tried.larger.has(bodyKey),
    });
    if (step === 'found' || step === 'wait' || votes.status === 'moreFailed') return;
    if (step === 'fetchMore') {
      votes.onEndReached();
      return;
    }
    // A roster change can leave the new office on the larger tab without
    // having searched its ordinary votes. Only mark the group that ended.
    current.tried[group].add(bodyKey);
    if (step === 'switchToLarger') {
      onSelectGroup('larger');
      return;
    }
    const startGroup = initialGroup(topic, requestedGroup);
    const groups: VoteGroup[] =
      requestedGroup === null && topic.largerCount >= 1 ? ['votes', 'larger'] : [startGroup];
    for (const body of bodies) {
      const nextGroup = groups.find((candidate) => !current.tried[candidate].has(body.bodyKey));
      if (nextGroup === undefined) continue;
      onSelectGroup(nextGroup);
      if (body.bodyKey !== bodyKey) onSelectBody(body.bodyKey);
      return;
    }
    if (refreshing) return;
    current.done = true;
    // Resolve the original route against the live choices, just as without a vote link.
    const startBody = initialBody(bodies, requestedBody);
    if (startGroup !== group) onSelectGroup(startGroup);
    if (startBody !== null && startBody !== bodyKey) onSelectBody(startBody);
  }, [
    voteKey,
    bodyKey,
    bodies,
    group,
    requestedBody,
    requestedGroup,
    topic,
    votes,
    refreshing,
    onSelectBody,
    onSelectGroup,
  ]);

  // A manual selection ends automatic navigation. The linked row can still take focus on arrival.
  return {
    linkedVoteIndex,
    voteTarget: {
      ref: voteFrame,
      onFocus: onVoteFocus,
      onBlur: () => {
        if (phase === 'focused') dismiss();
      },
    },
    scrollToVote: linkedVoteIndex >= 0 && phase === 'scroll',
    onSelectBody: (key) => {
      dismiss();
      if (search.current?.done === false) {
        search.current.done = true;
        onSelectGroup(initialGroup(topic, requestedGroup));
      }
      onSelectBody(key);
    },
    onSelectGroup: (next) => {
      dismiss();
      if (search.current !== null) search.current.done = true;
      onSelectGroup(next);
    },
  };
}
