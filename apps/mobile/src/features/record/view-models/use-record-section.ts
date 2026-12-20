import type { RecordTopic } from '@citizenrun/shared';
import { useCallback, useMemo } from 'react';

import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { usePersonRecordQuery } from '../data/person-record';
import { useRecordLinkShare } from '../data/share';

import { RECORD_COVERAGE_HREF, RECORD_METHOD_HREF, topicListHref } from './constants';
import { fundingTopicHref } from './record-section.build';
import type { RecordSectionModel } from './record-section.types';
import type { ItemFocus, ReceiptShare } from './shared.types';
import { useQuoteHistory } from './use-quote-history';
import { useRecordReportFlow } from './use-record-report-flow';
import { useReplyEditor } from './use-reply-editor';

const NO_TOPICS: readonly RecordTopic[] = [];

function answeredNotFound(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && failure.status === 404;
}

/**
 * The Record section of one person (E-REC-01, with E-REC-08 for a topic's quote history and, for the
 * claimed owner, E-REC-09, E-REC-10 and E-REC-04). Returns null and fetches nothing while `shown` is
 * false or the person is not known. The record is the server's: nothing here sorts, sums, filters or
 * words it.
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

  const { refetch: refetchRecordQuery } = recordQuery;
  const refetchRecord = useCallback(() => {
    void refetchRecordQuery();
  }, [refetchRecordQuery]);
  const reply = useReplyEditor({
    personId,
    enabled: active && input.isOwner,
    topics: record?.topics ?? NO_TOPICS,
    refetch: refetchRecord,
  });

  // After a report that placed a hold: the record and the open quote history, read again.
  const refetchHistory = quotes.refetch;
  const report = useRecordReportFlow({
    personId,
    refetch: () => {
      void refetchRecordQuery({ cancelRefetch: false });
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
    return recordQuery.status === 'error'
      ? {
          status: 'error',
          code: failureCode(readApiFailure(recordQuery.error)),
          onRetry: refetchRecord,
        }
      : { status: 'loading' };
  }
  return {
    status: 'ready',
    data: {
      record,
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
