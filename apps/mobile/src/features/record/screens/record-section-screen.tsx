import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { RecordSection } from '@/ui/components/record-section';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import {
  presentDocuments,
  presentExecutive,
  presentRecordLens,
  presentRecordSection,
  presentRecordService,
} from '@/ui/present/present-record';
import { reportControl } from '@/ui/present/present-report-sheet';
import { RECORD_SECTION_TEST_IDS } from '@/ui/present/record-section-ids';
import { space } from '@/ui/tokens';

import { AllVotesBlock } from '../components/all-votes-block';
import { QuoteHistorySheet } from '../components/quote-history-sheet';
import { BodyDepth, DocumentsBlock, ExecutiveBlock } from '../components/record-depth';
import { RecordLens } from '../components/record-lens';
import { RecordLoading, SECTION } from '../components/record-section-loading';
import { ReplyEditorHost } from '../components/reply-editor-host';
import { errorSentence, useRecordWords } from '../components/record-words';
import { ReportSheetHost } from '../components/report-sheet-host';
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

/** How long what stands under the newest votes waits for them: past it they may push it down. */
const VOTES_WAIT_MS = 5_000;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };

/** Whether the newest votes still hold back what stands under them. A request that never ends holds nothing back for good. */
function useVotesHoldBack(votes: RecordSectionData['votes']): boolean {
  const loading = votes?.status === 'loading';
  const [waited, setWaited] = useState(false);
  // Votes asked for once more are waited for once more.
  if (!loading && waited) setWaited(false);
  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => {
      setWaited(true);
    }, VOTES_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [loading]);
  return loading && !waited;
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
 * a group of their own, and so do the filed documents and the newest of all their votes; the lens keeps only the viewer's topics.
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
  const votesHoldBack = useVotesHoldBack(data.votes);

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
        votesOnTheWay={votesHoldBack}
        votes={
          data.votes === null ? null : (
            <AllVotesBlock
              votes={data.votes}
              report={data.report}
              offline={stale}
              onOpenLink={data.onOpenLink}
            />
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
  onAnswered,
}: {
  person: RecordSectionPerson;
  /**
   * Called before the answer is seen: whether the section has come, or failed or is not sent. A
   * section has come with its newest votes, so what stands under it is not pushed down by them.
   */
  onAnswered?: (came: boolean) => void;
}): JSX.Element | null {
  const model = useRecordSection({ ...person, shown: true, focus: null });
  const came = model?.status === 'ready';
  const votesHoldBack = useVotesHoldBack(came ? model.data.votes : null);
  const answered = came ? !votesHoldBack : model?.status !== 'loading';
  useLayoutEffect(() => {
    if (answered) onAnswered?.(came);
  }, [answered, came, onAnswered]);
  return <RecordSectionBlock model={model} />;
}
