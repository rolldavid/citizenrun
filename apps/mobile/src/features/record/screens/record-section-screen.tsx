import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { RecordSection } from '@/ui/components/record-section';
import { Rule } from '@/ui/components/rule';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import {
  RECORD_SECTION_TEST_IDS,
  presentDocuments,
  presentExecutive,
  presentRecordLens,
  presentRecordSection,
  presentRecordService,
} from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { size, space } from '@/ui/tokens';

import { QuoteHistorySheet } from '../components/quote-history-sheet';
import { BodyDepth, DocumentsBlock, ExecutiveBlock } from '../components/record-depth';
import { RecordLens } from '../components/record-lens';
import { ReplyEditorHost } from '../components/reply-editor-host';
import { ReportSheetHost, errorSentence, useRecordWords } from '../components/report-sheet-host';
import type {
  RecordSectionData,
  RecordSectionModel,
  RecordSectionPerson,
} from '../view-models/record-section.types';
import { useRecordSection } from '../view-models/use-record-section';

/** The ids of the section's own states and of the pseudo-screen that draws it alone. */
const SECTION_RETRY_TEST_ID = 'record.section-retry';
const SECTION_SCREEN_TEST_ID = 'record.section-screen';
/** The report sheet has one id on every screen that draws it. */
const REPORT_SHEET_TEST_ID = 'record.report-sheet';

/** The groups of lines the section shows while it loads. */
const LOADING_GROUPS = 3;

// One column, no wider than a column of long-form text: the width the ready section keeps.
const SECTION: ViewStyle = { alignSelf: 'stretch', width: '100%', maxWidth: size.longForm };
const AFTER_HEADER: ViewStyle = { marginTop: space.x3 };
const LOADING_GROUP: ViewStyle = { paddingVertical: space.x3 };
const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The section while it loads: its heading, one line, then three groups of lines split by soft rules. */
function RecordLoading(): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.section.title');
  return (
    <View
      role="region"
      aria-label={title}
      aria-busy={true}
      style={SECTION}
      testID={RECORD_SECTION_TEST_IDS.section}
    >
      <SectionHeader label={title} level={2} />
      <View style={AFTER_HEADER}>
        <Skeleton shape="line" />
      </View>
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
  );
}

/** The section when its answer failed: its heading, the code's sentence and another try. */
function RecordFailed({ code, onRetry }: { code: ErrorCode; onRetry: () => void }): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.section.title');
  return (
    <View role="region" aria-label={title} style={SECTION} testID={RECORD_SECTION_TEST_IDS.section}>
      <SectionHeader label={title} level={2} />
      <EmptyState
        kind="error"
        art="none"
        title={errorSentence(code, t)}
        action={{ label: t('common:ui.retry'), onPress: onRetry, testID: SECTION_RETRY_TEST_ID }}
      />
    </View>
  );
}

/**
 * The section with its answer: every line as the server sent it, in its order. Under each body
 * stand its attendance and its committee seats; an office that takes executive actions has them as
 * a group of their own, and so do the filed documents; the lens keeps only the viewer's topics.
 * While the answer is stale, every control that writes is shown and cannot be used. The history
 * sheet, the reply editor and the report sheet are each drawn once, and one of them is open at a
 * time.
 */
function RecordReady({ data, stale }: { data: RecordSectionData; stale: boolean }): JSX.Element {
  const { record: t, report: reportT, ctx } = useRecordWords();
  const { record, reply, quoteHistory } = data;

  // A seat, an executive act and a document each carry the control on their own target.
  const service = presentRecordService(data.service, record.bodies, t, ctx, {
    seatReport: (seat) => reportControl(data.report, seat.reportTarget, seat.name, reportT, stale),
  });
  const executive =
    record.executive === null
      ? null
      : presentExecutive(record.executive, t, ctx, {
          report: (row) => reportControl(data.report, row.reportTarget, row.title, reportT, stale),
        });
  const documents =
    data.documents === null
      ? null
      : presentDocuments(data.documents, t, ctx, {
          report: (document) =>
            reportControl(data.report, document.reportTarget, document.title, reportT, stale),
        });
  const lens = presentRecordLens(data.lens, t);

  const { props } = presentRecordSection(record, data.personName, t, ctx, {
    // Only "Your issues" hides a topic; every other state lists the record's own topics.
    ...(data.lens.shown && data.lens.value === 'mine' ? { topics: data.topics } : {}),
    alsoDropped: service.dropped + (executive?.dropped ?? 0) + (documents?.dropped ?? 0),
    methodHref: data.methodHref,
    coverageHref: data.coverageHref,
    topic: {
      report: (target, subject) => reportControl(data.report, target, subject, reportT, stale),
      onOpenHistory: quoteHistory.onOpen,
      onOpenLink: data.onOpenLink,
      reply: reply === null ? null : { onOpen: reply.onOpen },
      offline: stale,
      fundingHref: data.fundingHref,
      topicListHref: data.topicListHref,
    },
    ownerReply: reply === null ? null : { otherTopics: reply.otherTopics, onSelect: reply.onOpen },
  });

  /** A topic's neutral name: from the record, else from the topics a reply may still be started on. */
  const topicName = (issueId: string): string =>
    record.topics.find((topic) => topic.issueId === issueId)?.topicName ??
    reply?.otherTopics.find((topic) => topic.issueId === issueId)?.topicName ??
    '';
  const editing = reply?.issueId ?? null;
  const historyOf = quoteHistory.issueId;

  const bodies = [
    ...props.bodies.map((body) => {
      const depth = service.bodies.get(body.id);
      return depth === undefined ? body : { ...body, depth: <BodyDepth {...depth} /> };
    }),
    // What was sent for a body the record does not list stands after the bodies, under its name.
    ...service.rest.map((group) => ({
      id: group.id,
      name: group.name,
      lines: [],
      summary: null,
      composition: null,
      depth: <BodyDepth {...group.depth} />,
    })),
  ];

  return (
    <>
      <RecordSection
        {...props}
        bodies={bodies}
        lens={lens === null ? null : <RecordLens {...lens} />}
        executive={
          executive === null || executive.props === null ? null : (
            <ExecutiveBlock {...executive.props} />
          )
        }
        documents={
          documents === null || documents.props === null ? null : (
            <DocumentsBlock {...documents.props} />
          )
        }
      />
      <QuoteHistorySheet
        history={quoteHistory}
        topicName={historyOf === null ? '' : topicName(historyOf)}
        report={data.report}
        offline={stale}
        focusKey={data.focus?.param === 'quote' ? data.focus.value : null}
        onOpenLink={data.onOpenLink}
      />
      <ReplyEditorHost
        state={reply}
        topicName={topicName}
        hasReply={
          editing !== null &&
          record.topics.some((topic) => topic.issueId === editing && topic.reply !== null)
        }
      />
      <ReportSheetHost flow={data.report} testID={REPORT_SHEET_TEST_ID} />
    </>
  );
}

/**
 * The Record section inside a host screen, the same on a person's page and on its own screen:
 * there is no short form. Nothing is drawn for a null model: a section that is switched off leaves
 * no trace.
 */
export function RecordSectionBlock({ model }: { model: RecordSectionModel }): JSX.Element | null {
  if (model === null) {
    return null;
  }
  switch (model.status) {
    case 'loading':
      return <RecordLoading />;
    case 'error':
      return <RecordFailed code={model.code} onRetry={model.onRetry} />;
    case 'ready':
      return <RecordReady data={model.data} stale={model.stale} />;
    default:
      return assertNever(model);
  }
}

/** The pseudo-screen record-section: the section alone in a page-wide frame. */
export function RecordSectionScreenView({ vm }: { vm: RecordSectionModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID={SECTION_SCREEN_TEST_ID}>
      <View style={PAGE}>
        <RecordSectionBlock model={vm} />
      </View>
    </Screen>
  );
}

/**
 * A person's own Record section inside their page: it reads the section and draws it. The person's
 * page loads it, with the record catalog, on demand, so the page's first load carries none of it.
 */
export function RecordSectionForPerson({
  person,
}: {
  person: RecordSectionPerson;
}): JSX.Element | null {
  const model = useRecordSection({ ...person, shown: true, focus: null });
  return <RecordSectionBlock model={model} />;
}
