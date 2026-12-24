import { assertNever, methodPageMeta } from '@citizenrun/shared';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';

import { head } from '@/platform/head';
import { BasisSheet } from '@/ui/components/basis-sheet';
import { Link } from '@/ui/components/link';
import { MethodSection } from '@/ui/components/method-section';
import { Notice } from '@/ui/components/notice';
import { Screen, useScreenScrollProps } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useFocusOnMount } from '@/ui/focus';
import { presentBasisSheet } from '@/ui/present/present-committee';
import type { ReportControl } from '@/ui/present/present-funding';
import { reportControl } from '@/ui/present/present-report-sheet';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { errorSentence, useMethodWords } from '../components/method-words';
import {
  MONEY_ANCHORS,
  MoneySections,
  Paragraphs,
  sectionTestID,
  sectionTitles,
} from '../components/money-sections';
import type { MoneyPart, PageAnchor } from '../components/money-sections';
import {
  LINK_ROW,
  PageFailed,
  PageNotFound,
  PageOffline,
  QUIET,
  leave,
} from '../components/page-states';
import { usePublicPageReady } from '../components/public-page';
import { CoverageSection, RUBRIC_ANCHORS, RubricSections } from '../components/record-sections';
import { ReportSheetHost } from '../components/report-sheet-host';
import { TopicsSection, topicAnchor } from '../components/topic-sections';
import type { MoneyTopic } from '../components/topic-sections';
import type { HowWeCountViewModel } from '../view-models/how-we-count.types';
import { METHOD_TEST_IDS } from '../view-models/test-ids';
import { useHowWeCountViewModel } from '../view-models/use-how-we-count-view-model';

type ReadyMethod = Extract<HowWeCountViewModel, { status: 'ready' }>;

const SCREEN_TEST_ID = METHOD_TEST_IDS.screen;
const CONTENTS_TEST_ID = METHOD_TEST_IDS.contents;
/** The report sheet has one id on every screen that draws it. */
const REPORT_SHEET_TEST_ID = 'record.report-sheet';

/** The lines that stand for the contents list while the page loads, and the sections under them. */
const LOADING_CONTENTS_LINES = 5;
const LOADING_SECTIONS = 2;
/** The groups of lines that stand for the money sections while they load inside a ready page. */
const LOADING_PART_GROUPS = 3;

const FILL: ViewStyle = { flex: 1 };
const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const LOADING_SECTION: ViewStyle = { marginTop: space.x8 };
const PART: ViewStyle = { marginTop: space.x8 };
const PART_GROUP: ViewStyle = { paddingVertical: space.x3 };

/** The sections that come with the money part, as plain anchors. */
const MONEY_SECTIONS: readonly string[] = MONEY_ANCHORS;

/** Moves focus to a section's heading once, when it mounts: the page mounts one for each anchor it lands on. */
function HeadingFocus({ target }: { target: RefObject<HostInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/** The page while it loads: lines in the place of the contents list and of two sections. */
function MethodLoading(): JSX.Element {
  return (
    <View style={PAGE}>
      <Skeleton shape="line" lines={LOADING_CONTENTS_LINES} />
      <View {...QUIET}>
        {Array.from({ length: LOADING_SECTIONS }, (_each, index) => (
          <View key={index} style={LOADING_SECTION}>
            <Skeleton shape="line" lines={3} />
          </View>
        ))}
      </View>
    </View>
  );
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
 * The page itself: the list of its sections, then the sections, one column of headings, sentences
 * and small tables. Each part of the page is drawn as its own answer arrives, and a part that is
 * switched off is absent with its entries of the list. When the address names a section or a
 * topic, the page moves to it and its heading takes focus, on the first view and each time the
 * address names another.
 */
function MethodPage({ vm, scrollRef }: MethodPageProps): JSX.Element {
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
  // The sections the contents list names, in the page's order: a part that is switched off has
  // none, and the money sections are named from the first view, while they load.
  const listed: readonly PageAnchor[] = [
    ...(money === null ? [] : MONEY_ANCHORS),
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
      <View role="list" testID={CONTENTS_TEST_ID}>
        {listed.map((each) => (
          <View key={each} role="listitem" style={LINK_ROW}>
            <Link href={`/how-we-count#${each}`} testID={`${CONTENTS_TEST_ID}-${each}`}>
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
          <View style={LINK_ROW}>
            <Link href={correctionsHref} testID={`${sectionTestID('corrections')}-log`}>
              {t('method:corrections.title')}
            </Link>
          </View>
          <View style={LINK_ROW}>
            <Link
              href={supportHref}
              external={true}
              testID={`${sectionTestID('corrections')}-form`}
            >
              {t('record:ui.report.form')}
            </Link>
          </View>
        </View>
      </MethodSection>

      {anchor === null ? null : <HeadingFocus key={anchor} target={landed} />}

      <TopicBasis vm={vm} topics={topics} />
      <ReportSheetHost flow={vm.data.report} testID={REPORT_SHEET_TEST_ID} />
    </View>
  );
}

type PageScrollProps = {
  scrollRef: RefObject<ScrollViewInstance | null>;
  children: ReactNode;
};

/**
 * The page's own scroll area, which the page moves to a section. It reaches both edges of the room
 * beside the rail, so the page scrolls from anywhere in it, and its content keeps the column.
 */
function PageScroll({ scrollRef, children }: PageScrollProps): JSX.Element {
  const layout = useBreakpoint();
  const told = useScreenScrollProps();
  const side = layout.gutter + Math.max(0, (layout.mainWidth - size.longForm) / 2);
  return (
    <ScrollView
      ref={scrollRef}
      style={[FILL, { marginHorizontal: -side }]}
      contentContainerStyle={{ paddingHorizontal: side }}
      keyboardShouldPersistTaps="handled"
      testID={`${SCREEN_TEST_ID}-scroll`}
      {...(told ?? {})}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

/**
 * SCR-how-we-count: the published rule as a long-form page, in every state of its view-model. The
 * bar and its title stay through all of them; the ready page scrolls in its own area.
 */
export function HowWeCountScreenView({ vm }: { vm: HowWeCountViewModel }): JSX.Element {
  const { t } = useMethodWords();
  const scrollRef = useRef<ScrollViewInstance>(null);

  const bodyOf = (): ReactNode => {
    switch (vm.status) {
      case 'loading':
        return <MethodLoading />;
      case 'notFound':
        return (
          <PageNotFound
            testID={METHOD_TEST_IDS.notFound}
            actionTestID={`${METHOD_TEST_IDS.notFound}-action`}
          />
        );
      case 'error':
        return (
          <PageFailed code={vm.code} onRetry={vm.onRetry} retryTestID={`${SCREEN_TEST_ID}-retry`} />
        );
      case 'offline':
        return <PageOffline onRetry={vm.onRetry} retryTestID={`${SCREEN_TEST_ID}-retry`} />;
      case 'ready':
        return (
          <PageScroll scrollRef={scrollRef}>
            <MethodPage vm={vm} scrollRef={scrollRef} />
          </PageScroll>
        );
      default:
        return assertNever(vm);
    }
  };

  const ready = vm.status === 'ready';
  return (
    <Screen
      width="longForm"
      // The ready page scrolls in its own area; every other state in the screen's.
      scroll={!ready}
      offline={ready && vm.stale}
      appBar={{ variant: 'screen', title: t('method:title'), onBack: leave }}
      testID={SCREEN_TEST_ID}
    >
      {bodyOf()}
    </Screen>
  );
}

export function HowWeCountScreen(): JSX.Element {
  const { plain } = useMethodWords();
  const vm = useHowWeCountViewModel();
  // The title's address is no part of it.
  const { title } = methodPageMeta({ page: 'how_we_count', path: '/how-we-count' }, plain, '');
  return (
    <>
      <head.Title>{title}</head.Title>
      <HowWeCountScreenView vm={vm} />
    </>
  );
}
