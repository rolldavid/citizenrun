import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type {
  NativeScrollEvent,
  NativeSyntheticEvent,
  ViewInstance,
  ViewStyle,
} from 'react-native';

import { Notice } from '@/ui/components/notice';
import { OwnWords } from '@/ui/components/own-words';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Rule } from '@/ui/components/rule';
import { Sheet } from '@/ui/components/sheet';
import { Skeleton } from '@/ui/components/skeleton';
import { useKeptForm } from '@/ui/components/use-kept-form';
import type { ReportControl } from '@/ui/present/present-funding';
import { presentOwnWords } from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { RecordSectionData } from '../view-models/record-section.types';
import type { RecordReportFlow } from '../view-models/shared.types';

import { useRecordWords } from './record-words';

/** The quote history sheet, and its items by their place from 0. */
export const QUOTE_HISTORY_TEST_ID = 'record.quote-history';

/** The groups of lines the sheet shows while its first page loads. */
const LOADING_GROUPS = 2;
/** How near the end of the list a scroll counts as reaching it. */
const NEAR_END = size.listRowMin;

// A long list scrolls inside its sheet and a short one takes its own height.
const SHRINKS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const ITEM: ViewStyle = { paddingVertical: space.x3 };
/** A view that takes focus from code is no control: it can hold the focus and draws no ring. */
const LANDING = { tabIndex: -1 } as const;
const LANDING_STYLE: ViewStyle = { ...ITEM, outlineStyle: 'solid', outlineWidth: 0 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * The style of the list's scroll area. On a phone the sheet gives it the room it has. In the dialog
 * form the frame grows with what it holds, so the area stops at the window's height less the
 * frame's own padding, the sheet's heading and the room kept clear round the frame.
 */
function useScrollArea(open: boolean): ViewStyle {
  const layout = useBreakpoint();
  if (useKeptForm(open)) {
    return SHRINKS;
  }
  const chrome = layout.gutter * 2 + space.x6 * 2 + space.x12 * 2;
  return { ...SHRINKS, maxHeight: Math.max(size.listRowMin * 3, layout.height - chrome) };
}

/** A report control that closes the history before it opens the report sheet: one overlay at a time. */
function afterClosing(control: ReportControl, close: () => void): ReportControl {
  if (control === null || !('onPress' in control)) {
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
 * A topic's statements, newest first as they were sent: the current one first, known by its place
 * alone. Each is the person's own words with the page they are from and its own report control,
 * and a held one is the notice in its place. The list asks for its next page when its end is
 * reached. A link that names an older statement lands on it once.
 */
export function QuoteHistorySheet({
  history,
  topicName,
  report,
  offline,
  focusKey,
  onOpenLink,
}: {
  history: RecordSectionData['quoteHistory'];
  topicName: string;
  report: RecordReportFlow;
  offline: boolean;
  focusKey: string | null;
  onOpenLink: (url: string) => void;
}): JSX.Element {
  const { t: words, record: t, report: reportT, ctx } = useRecordWords();
  const area = useScrollArea(history.issueId !== null);
  const { quotes } = history;
  const { status, onEndReached } = quotes;

  // The statement a link names takes the focus once, when it first arrives.
  const landing = useRef<ViewInstance>(null);
  const landed = useRef(false);
  const lands =
    focusKey !== null && quotes.items.some((q) => q.reportTarget.targetKey === focusKey);
  useEffect(() => {
    const target: { focus?: () => void } | null = landing.current;
    if (!lands || landed.current || target === null) return;
    landed.current = true;
    if (typeof target.focus === 'function') target.focus();
  }, [lands]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const left = contentSize.height - layoutMeasurement.height - contentOffset.y;
    if (status === 'ready' && left <= NEAR_END) {
      onEndReached();
    }
  };

  return (
    <Sheet
      open={history.issueId !== null}
      onClose={history.onClose}
      title={t('record:ui.quote.historyTitle')}
      testID={QUOTE_HISTORY_TEST_ID}
    >
      <ScrollView
        style={area}
        contentContainerStyle={ROW_ROOM.content}
        onScroll={onScroll}
        scrollEventThrottle={16}
        testID={`${QUOTE_HISTORY_TEST_ID}-list`}
        showsVerticalScrollIndicator={false}
      >
        {status === 'loading' ? (
          <View aria-busy={true}>
            {Array.from({ length: LOADING_GROUPS }, (_each, index) => (
              <View key={index} {...(index === 0 ? {} : QUIET)}>
                {index === 0 ? null : <Rule variant="soft" />}
                <View style={ITEM}>
                  <Skeleton shape="line" lines={3} />
                </View>
              </View>
            ))}
          </View>
        ) : null}
        {quotes.items.map((quote, index) => {
          const { props } = presentOwnWords(quote, t, ctx, {
            onOpenHistory: null,
            report: afterClosing(
              reportControl(report, quote.reportTarget, topicName, reportT, offline),
              history.onClose,
            ),
            onOpen: onOpenLink,
            testID: `${QUOTE_HISTORY_TEST_ID}-${String(index)}`,
          });
          // A statement this build has no words for keeps its place and draws nothing.
          if (props.line === null && props.underReview === null) {
            return null;
          }
          const named = focusKey !== null && quote.reportTarget.targetKey === focusKey;
          return (
            <View key={quote.id}>
              {index === 0 ? null : <Rule variant="soft" />}
              {named ? (
                <View ref={landing} style={LANDING_STYLE} {...LANDING}>
                  <OwnWords {...props} />
                </View>
              ) : (
                <View style={ITEM}>
                  <OwnWords {...props} />
                </View>
              )}
            </View>
          );
        })}
        {status === 'loadingMore' ? (
          <View>
            <Rule variant="soft" />
            <View style={ITEM}>
              <Skeleton shape="line" lines={3} />
            </View>
          </View>
        ) : null}
        {status === 'moreFailed' ? (
          <View style={ITEM}>
            <Notice
              kind="error"
              text={words('errors:generic')}
              action={{
                label: words('common:ui.retry'),
                onPress: quotes.onRetryMore,
                testID: `${QUOTE_HISTORY_TEST_ID}-retry`,
              }}
              testID={`${QUOTE_HISTORY_TEST_ID}-error`}
            />
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
