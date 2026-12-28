import type { RecordTopic } from '@citizenrun/shared';
import { getGetPersonRecordQueryKey } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { usePersonRecordQuery } from '../data/person-record';
import { usePersonDocumentsQuery, usePersonServiceQuery } from '../data/service';
import { useViewerIssueIds } from '../data/viewer-issues';
import { useRecordLinkShare } from '../data/share';
import { usePersonVotesPages } from '../data/votes';

import { RECORD_COVERAGE_HREF, RECORD_METHOD_HREF, topicListHref } from './constants';
import { fundingTopicHref, lensShown, lensTopics, recentVotes } from './record-section.build';
import type { RecordLens, RecordLensValue, RecordSectionModel } from './record-section.types';
import { voteItems } from './record-votes.build';
import type { RecentVotes } from './record-votes.types';
import type { ItemFocus, ReceiptShare } from './shared.types';
import { useQuoteHistory } from './use-quote-history';
import { useRecordReportFlow } from './use-record-report-flow';
import { useReplyEditor } from './use-reply-editor';
import { useStalled } from './use-stalled';

const NO_TOPICS: readonly RecordTopic[] = [];
const NO_ISSUES: readonly string[] = [];

function answeredNotFound(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && failure.status === 404;
}

/**
 * The Record section of one person (E-REC-01, with E-REC-08 for a topic's quote history and, for the
 * claimed owner, E-REC-09, E-REC-10 and E-REC-04), with the person's committee seats and attendance
 * and their documents as sent, and the newest of all their votes (E-REC-16). Returns null and fetches nothing while `shown` is false or the person
 * is not known. The record is the server's: nothing here sorts, sums or words it; the lens only
 * hides the topics that are not the viewer's, in the order sent.
 */
export function useRecordSection(input: {
  personId: string | null;
  slug: string;
  personName: string;
  shown: boolean;
  focus: ItemFocus;
  isOwner: boolean;
}): RecordSectionModel {
  const { personId, slug, personName, focus } = input;
  const active = input.shown && personId !== null;
  const recordQuery = usePersonRecordQuery(personId, active);
  const online = useIsOnline();
  const share = useRecordLinkShare();
  const quotes = useQuoteHistory(personId, active);
  const record = active ? recordQuery.data : undefined;
  const serviceQuery = usePersonServiceQuery(personId, active);
  const documentsQuery = usePersonDocumentsQuery(personId, active);
  // Votes are listed in the bodies the record shows: with none there is nothing to ask for.
  const votesPages = usePersonVotesPages({
    personId,
    vote: null,
    enabled: active && record !== undefined && record.bodies.length > 0,
  });
  const issues = useViewerIssueIds();
  // A new list only when the ids change, so the topics are not filtered again on every render.
  const issuesKey = issues.join(',');
  const viewerIssueIds = useMemo(
    () => (issuesKey === '' ? NO_ISSUES : issuesKey.split(',')),
    [issuesKey],
  );
  // The lens belongs to one person: another person starts at "All topics".
  const [lensChoice, setLensChoice] = useState<{
    personId: string | null;
    value: RecordLensValue;
  }>({ personId, value: 'all' });
  const shownLens = lensShown(viewerIssueIds);
  const lensValue: RecordLensValue =
    shownLens && lensChoice.personId === personId ? lensChoice.value : 'all';
  const onLensChange = useCallback(
    (value: RecordLensValue) => {
      setLensChoice({ personId, value });
    },
    [personId],
  );
  const lens = useMemo<RecordLens>(
    () => ({ value: lensValue, onChange: onLensChange, shown: shownLens }),
    [lensValue, onLensChange, shownLens],
  );
  const allTopics = record?.topics ?? NO_TOPICS;
  const topics = useMemo(
    () => lensTopics(allTopics, viewerIssueIds, lensValue),
    [allTopics, viewerIssueIds, lensValue],
  );

  const priorOnly = record?.coverage === 'prior_office_only';
  const { refetch: refetchRecordQuery } = recordQuery;
  const refetchRecord = useCallback(() => {
    void refetchRecordQuery();
  }, [refetchRecordQuery]);
  const client = useQueryClient();
  const { stalled, again } = useStalled(
    active && record === undefined && recordQuery.status === 'pending' ? personId : null,
  );
  // A request that never ends is given up first: else asking again would only join it.
  const askAgain = async () => {
    if (personId === null) return;
    again();
    await client.cancelQueries({ queryKey: getGetPersonRecordQueryKey(personId), exact: true });
    refetchRecord();
  };
  const reply = useReplyEditor({
    personId,
    // Own words belong to a present office or race: earlier votes alone take no reply (INV-76).
    enabled: active && input.isOwner && !priorOnly,
    topics: record?.topics ?? NO_TOPICS,
    refetch: refetchRecord,
  });

  // After a report that placed a hold: the record, the seats, the documents and the open quote
  // history, read again.
  const refetchHistory = quotes.refetch;
  const { refetch: refetchService } = serviceQuery;
  const { refetch: refetchDocuments } = documentsQuery;
  const { refetch: refetchVotes } = votesPages;
  const report = useRecordReportFlow({
    personId,
    refetch: () => {
      void refetchRecordQuery({ cancelRefetch: false });
      void refetchService({ cancelRefetch: false });
      void refetchDocuments({ cancelRefetch: false });
      if (votesPages.data !== undefined) void refetchVotes({ cancelRefetch: false });
      refetchHistory();
    },
  });

  const fundingHref = useCallback(
    (each: { cycle: number; committees: readonly string[] }) => fundingTopicHref(slug, each),
    [slug],
  );
  const { onShare } = share;
  const receiptShare = useMemo<ReceiptShare>(
    () => ({
      onShare: (itemUrl) => {
        onShare(itemUrl, personName);
      },
    }),
    [onShare, personName],
  );
  const onOpenLink = useCallback((url: string) => {
    void links.openExternal(url);
  }, []);

  if (!active) {
    return null;
  }
  // The switch or the scope rule turned off between the person's answer and this one.
  if (recordQuery.error !== null && answeredNotFound(recordQuery.error)) {
    return null;
  }
  if (record === undefined) {
    if (recordQuery.status === 'error') {
      return {
        status: 'error',
        code: failureCode(readApiFailure(recordQuery.error)),
        onRetry: refetchRecord,
      };
    }
    // No answer in good time is said as one that never came, and marked as only late.
    return stalled
      ? { status: 'error', code: 'unavailable', onRetry: () => void askAgain(), late: true }
      : { status: 'loading' };
  }
  let votes: RecentVotes = null;
  if (votesPages.data !== undefined) {
    votes = recentVotes(voteItems(votesPages.data), slug);
  } else if (votesPages.error !== null) {
    // A list that is not sent leaves no trace; any other failure says so and can be tried again.
    votes = answeredNotFound(votesPages.error)
      ? null
      : {
          status: 'failed',
          code: failureCode(readApiFailure(votesPages.error)),
          onRetry: () => void refetchVotes(),
        };
  } else if (votesPages.fetchStatus === 'paused') {
    votes = { status: 'failed', code: null, onRetry: () => void refetchVotes() };
  } else if (votesPages.fetchStatus === 'fetching') {
    votes = { status: 'loading' };
  }
  return {
    status: 'ready',
    data: {
      record,
      topics,
      lens,
      actionsHref: record.executive?.href ?? null,
      // Each family's own read: a failure or a 404 leaves it out, never the section.
      service: serviceQuery.data ?? null,
      documents: documentsQuery.data ?? null,
      votes,
      personName,
      fundingHref,
      topicListHref,
      quoteHistory: quotes.history,
      reply,
      focus,
      report,
      share: receiptShare,
      shareMenu: share.menu,
      onOpenLink,
      methodHref: RECORD_METHOD_HREF,
      coverageHref: RECORD_COVERAGE_HREF,
    },
    refreshing: recordQuery.fetchStatus === 'fetching',
    stale: !online,
  };
}
