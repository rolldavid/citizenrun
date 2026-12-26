import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';

import { BasisSheet } from '@/ui/components/basis-sheet';
import { Link } from '@/ui/components/link';
import { MethodSection } from '@/ui/components/method-section';
import { Notice } from '@/ui/components/notice';
import { Skeleton } from '@/ui/components/skeleton';
import { useFocusOnMount } from '@/ui/focus';
import { presentBasisSheet } from '@/ui/present/present-committee';
import type { ReportControl } from '@/ui/present/present-funding';
import { reportControl } from '@/ui/present/present-report-sheet';
import { space } from '@/ui/tokens';

import type { HowWeCountViewModel } from '../view-models/how-we-count.types';
import { placesOf } from '../view-models/how-we-count.build';
import { METHOD_TEST_IDS } from '../view-models/test-ids';

import { errorSentence, useMethodWords } from './method-words';
import { MONEY_ANCHORS, MoneySections, sectionTestID, sectionTitles } from './money-sections';
import type { MoneyPart, PageAnchor } from './money-sections';
import { LINK_ROW, QUIET } from './page-states';
import { Paragraphs } from './prose-parts';
import { usePublicPageReady } from './public-page';
import { CoverageSection, RUBRIC_ANCHORS, RubricSections } from './record-sections';
import { ReportSheetHost } from './report-sheet-host';
import { TopicsSection, topicAnchor } from './topic-sections';
import type { MoneyTopic } from './topic-sections';

// What the screen draws once the page has answered. It loads it on demand, by
// './method-page-loader' (D-448).

type ReadyMethod = Extract<HowWeCountViewModel, { status: 'ready' }>;

const CONTENTS_TEST_ID = METHOD_TEST_IDS.contents;
/** The report sheet has one id on every screen that draws it. */
const REPORT_SHEET_TEST_ID = 'record.report-sheet';
/** The groups of lines that stand for the money sections while they load inside a ready page. */
const LOADING_PART_GROUPS = 3;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const SUMMARY: ViewStyle = { marginBottom: space.x6 };
const PART: ViewStyle = { marginTop: space.x8 };
const PART_GROUP: ViewStyle = { paddingVertical: space.x3 };

/** The sections that come with the money part, as plain anchors. */
const MONEY_SECTIONS: readonly string[] = MONEY_ANCHORS;

/** Moves focus to a section's heading once, when it mounts: the page mounts one for each anchor it lands on. */
function HeadingFocus({ target }: { target: RefObject<HostInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/** The money sections while they are not ready inside a ready page: lines, or what failed. */
function MoneyPartState({ part }: { part: Exclude<MoneyPart, { status: 'ready' }> }): JSX.Element {
  const { t, plain } = useMethodWords();
  if (part.status === 'error') {
    return (
      <View style={PART}>
        <Notice
          kind="error"
          text={errorSentence(part.code, plain)}
          action={{
            label: t('common:ui.retry'),
            onPress: part.onRetry,
            testID: 'method.money-retry',
          }}
          testID="method.money-error"
        />
      </View>
    );
  }
  return (
    <View style={PART} testID="method.money-loading">
      {Array.from({ length: LOADING_PART_GROUPS }, (_each, index) => (
        <View key={index} style={PART_GROUP} {...(index === 0 ? {} : QUIET)}>
          <Skeleton shape="line" lines={3} />
        </View>
      ))}
    </View>
  );
}

type ReadyData = ReadyMethod['data'];
/** The committee whose basis is shown, with the list it was opened from. */
type ShownBasis = Pick<ReadyData['basis'], 'item' | 'issueId'>;

/**
 * The basis sheet of the committee the reader opened from a topic's list, drawn once. It names the
 * topic of that list, because a committee can be on several. Its report control closes it before
 * the report sheet opens, so one sheet never stands over another, and leaving the page closes it.
 * While it closes it keeps what it showed.
 */
function TopicBasis({
  vm,
  topics,
}: {
  vm: ReadyMethod;
  topics: readonly MoneyTopic[] | null;
}): JSX.Element | null {
  const { funding, report: reportT, ctx } = useMethodWords();
  const { basis, topicLists, report, committeeHref } = vm.data;
  const { onClose } = basis;
  const open = basis.item !== null;

  // What the sheet last showed, so it does not empty while it goes away.
  const [shown, setShown] = useState<ShownBasis>({ item: basis.item, issueId: basis.issueId });
  if (basis.item !== null && (basis.item !== shown.item || basis.issueId !== shown.issueId)) {
    setShown({ item: basis.item, issueId: basis.issueId });
  }

  // A page the reader has left for another keeps no sheet over it.
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused && open) onClose();
  }, [focused, open, onClose]);

  const { item, issueId } = open ? basis : shown;
  if (item === null) {
    return null;
  }
  const topicName =
    (issueId === null ? undefined : topicLists[issueId]?.list?.topicName) ??
    topics?.find((topic) => topic.issueId === issueId)?.topicName ??
    '';
  const control = reportControl(report, item.reportTarget, item.name, reportT, vm.stale);
  // The control that opens the report sheet closes this sheet first; the correction form's link
  // and the offline form are passed on as they are.
  const closing: ReportControl =
    control !== null && 'onPress' in control
      ? {
          label: control.label,
          onPress: () => {
            onClose();
            control.onPress();
          },
        }
      : control;
  return (
    <BasisSheet
      {...presentBasisSheet(item, topicName, funding, ctx, {
        committeeHref,
        report: closing,
        onClose,
        testID: METHOD_TEST_IDS.basisSheet,
      })}
      open={open}
    />
  );
}

type MethodPageProps = {
  vm: ReadyMethod;
  /** The page's scroll area, which the page moves to the section an address names. */
  scrollRef: RefObject<ScrollViewInstance | null>;
};

/**
 * The page itself: what is counted, in a few sentences, the list of its sections, then the
 * sections, one column of headings, sentences and small tables. Each part of the page is drawn as
 * its own answer arrives, and a part that is switched off is absent with its entries of the list.
 * When the address names a section or a topic, the page moves to it and its heading takes focus, on
 * the first view and each time the address names another.
 */
export function MethodPage({ vm, scrollRef }: MethodPageProps): JSX.Element {
  const words = useMethodWords();
  const { t } = words;
  const { money, rubric, coverage, correctionsHref, supportHref, publicPage } = vm.data;
  usePublicPageReady(publicPage);

  const titles = sectionTitles(t);
  // The heading the address names, a section's or a topic's: the one heading that is handed this.
  const landed = useRef<ViewInstance>(null);
  const content = useRef<ViewInstance>(null);

  // The topic lists come with the money part, and only while they are published.
  const topics = money?.status === 'ready' ? money.data.topics : null;
  // An older answer sends no places: the page then has no section for them.
  const hasPlaces = money?.status !== 'ready' || placesOf(money.data) !== null;
  // The sections the contents list names, in the page's order: a part that is switched off has
  // none, and the money sections are named from the first view, while they load.
  const listed: readonly PageAnchor[] = [
    ...(money === null ? [] : MONEY_ANCHORS.filter((each) => each !== 'places' || hasPlaces)),
    ...(topics === null ? [] : (['topics'] as const)),
    // Where executive actions are read stands with the record part, after its rules.
    ...(rubric === null ? [] : ([...RUBRIC_ANCHORS, 'executive'] as const)),
    ...(coverage === null ? [] : (['coverage'] as const)),
    'corrections',
  ];
  // The sections whose headings stand on the page now: the money sections come with their answer.
  const drawn = listed.filter(
    (each) => money?.status === 'ready' || !MONEY_SECTIONS.includes(each),
  );

  // The section or the topic the address names, once the page draws it.
  const named = vm.data.anchor;
  const anchor =
    named !== null &&
    (drawn.some((each) => each === named) ||
      (topics ?? []).some((topic) => topicAnchor(topic.issueId) === named))
      ? named
      : null;
  useEffect(() => {
    const heading = anchor === null ? null : landed.current;
    const within = content.current;
    if (heading === null || within === null) return;
    // A cut: the page never glides to a section. The heading keeps a little room over it.
    heading.measureLayout(within, (_x, y) => {
      scrollRef.current?.scrollTo({ x: 0, y: Math.max(0, y - space.x4), animated: false });
    });
  }, [anchor, scrollRef]);

  return (
    <View ref={content} collapsable={false} style={PAGE}>
      <View style={SUMMARY} testID={METHOD_TEST_IDS.summary}>
        <Paragraphs
          texts={[
            ...(money === null ? [] : [t('method:summary.money')]),
            ...(rubric === null ? [] : [t('method:summary.votes')]),
            t('method:summary.missing'),
          ]}
        />
      </View>

      <View role="list" testID={CONTENTS_TEST_ID}>
        {listed.map((each) => (
          <View key={each} role="listitem">
            <Link
              href={`/how-we-count#${each}`}
              row={LINK_ROW}
              testID={`${CONTENTS_TEST_ID}-${each}`}
            >
              {titles[each]}
            </Link>
          </View>
        ))}
      </View>

      {money === null ? null : money.status === 'ready' ? (
        <MoneySections
          money={money.data}
          titles={titles}
          landing={anchor}
          landingRef={landed}
          words={words}
        />
      ) : (
        <MoneyPartState part={money} />
      )}

      {topics === null ? null : (
        <TopicsSection
          topics={topics}
          topicLists={vm.data.topicLists}
          onOpenTopic={vm.data.onOpenTopic}
          onOpenBasis={vm.data.basis.onOpen}
          title={titles.topics}
          landing={anchor}
          landingRef={landed}
          words={words}
        />
      )}

      {rubric === null ? null : (
        <RubricSections
          part={rubric}
          titles={titles}
          landing={anchor}
          landingRef={landed}
          words={words}
        />
      )}

      {rubric === null ? null : (
        <MethodSection
          anchor="executive"
          title={titles.executive}
          {...(anchor === 'executive' ? { ref: landed } : {})}
          testID={sectionTestID('executive')}
        >
          <Paragraphs texts={[t('method:executive.body')]} />
        </MethodSection>
      )}

      {coverage === null ? null : (
        <CoverageSection
          part={coverage}
          titles={titles}
          landing={anchor}
          landingRef={landed}
          words={words}
        />
      )}

      <MethodSection
        anchor="corrections"
        title={titles.corrections}
        {...(anchor === 'corrections' ? { ref: landed } : {})}
        testID={sectionTestID('corrections')}
      >
        <Paragraphs texts={[t('method:corrections.intro')]} />
        <View>
          <Link
            href={correctionsHref}
            row={LINK_ROW}
            testID={`${sectionTestID('corrections')}-log`}
          >
            {t('method:corrections.title')}
          </Link>
          <Link
            href={supportHref}
            external={true}
            row={LINK_ROW}
            testID={`${sectionTestID('corrections')}-form`}
          >
            {t('record:ui.report.form')}
          </Link>
        </View>
      </MethodSection>

      {anchor === null ? null : <HeadingFocus key={anchor} target={landed} />}

      <TopicBasis vm={vm} topics={topics} />
      <ReportSheetHost flow={vm.data.report} testID={REPORT_SHEET_TEST_ID} />
    </View>
  );
}
