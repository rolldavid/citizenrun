import type { PersonDetail, PersonRecord, RecordTopic, RecordVoteRow } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { usePersonBySlugQuery } from '../data/person';
import { usePersonRecordQuery } from '../data/person-record';
import { useRecordLinkShare } from '../data/share';
import { usePersonRecordVotesPages } from '../data/votes';

import { RECORD_COVERAGE_HREF, RECORD_METHOD_HREF, topicListHref } from './constants';
import { answeredNotFound, recordShownFor } from './person-record.build';
import {
  initialBody,
  initialGroup,
  issueBodies,
  toPagedStatus,
  topicOf,
  voteFocusStep,
} from './record-issue.build';
import type { RecordIssueBody, RecordIssueViewModel } from './record-issue.types';
import { fundingTopicHref } from './record-section.build';
import type { ItemFocus, ReceiptShare } from './shared.types';
import { useQuoteHistory } from './use-quote-history';
import { useRecordReportFlow } from './use-record-report-flow';
import { useReplyEditor } from './use-reply-editor';

type Group = 'votes' | 'larger';

const NO_TOPICS: readonly RecordTopic[] = [];
const NO_BODIES: readonly RecordIssueBody[] = [];

function measureHref(slug: string): string {
  return '/measures/' + slug;
}

/**
 * SCR-c-slug-record-issue: one topic's receipts for one person. The person (E-PPL-01) and the record
 * (E-REC-01, the section's cache entry) say whether the page exists; the rows are E-REC-02's, one
 * group at a time, 20 per page, in the order sent. Nothing here sorts, filters or counts them.
 */
export function useRecordIssueViewModel(input: {
  slug: string;
  issueId: string;
  focus: ItemFocus;
  body: string | null;
  group: Group | null;
}): RecordIssueViewModel {
  const { slug, issueId, focus } = input;
  const personQuery = usePersonBySlugQuery(slug);
  const detail = personQuery.data;
  const shown = detail !== undefined && recordShownFor(detail);
  const personId = detail?.id ?? null;
  const name = detail?.name ?? '';
  const recordQuery = usePersonRecordQuery(personId, shown);
  const record: PersonRecord | undefined = shown ? recordQuery.data : undefined;
  const topic = record === undefined ? null : topicOf(record, issueId);
  const known = topic !== null;
  const largerCount = topic?.largerCount ?? 0;
  const online = useIsOnline();

  // The body and the group change what is fetched; each starts where the link asked.
  const bodies = useMemo(() => (record === undefined ? NO_BODIES : issueBodies(record)), [record]);
  const [chosenBody, setChosenBody] = useState<string | null>(null);
  const bodyKey =
    bodies.length < 2
      ? null
      : chosenBody !== null && bodies.some((each) => each.bodyKey === chosenBody)
        ? chosenBody
        : initialBody(bodies, input.body);
  const [chosenGroup, setChosenGroup] = useState<Group | null>(null);
  const group: Group =
    topic === null
      ? 'votes'
      : chosenGroup !== null && (chosenGroup === 'votes' || largerCount >= 1)
        ? chosenGroup
        : initialGroup(topic, input.group);

  // Both groups' pages, always in this order; only the selected one is enabled.
  const votesEnabled = shown && known && group === 'votes';
  const largerEnabled = shown && known && largerCount >= 1 && group === 'larger';
  const votesPages = usePersonRecordVotesPages({
    personId,
    issueId,
    bodyKey,
    group: 'votes',
    enabled: votesEnabled,
  });
  const largerPages = usePersonRecordVotesPages({
    personId,
    issueId,
    bodyKey,
    group: 'larger',
    enabled: largerEnabled,
  });
  const selected = group === 'votes' ? votesPages : largerPages;
  const { data: pagesData, isPending, isError, isFetching, isFetchingNextPage } = selected;
  const { hasNextPage, isFetchNextPageError, fetchNextPage, refetch: refetchSelected } = selected;

  const items = useMemo<readonly RecordVoteRow[]>(
    () => (pagesData?.pages ?? []).flatMap((page) => page.items),
    [pagesData],
  );
  const status = toPagedStatus({
    isPending,
    isError,
    hasData: pagesData !== undefined,
    isFetchingNextPage,
    hasNextPage,
    isFetchNextPageError,
  });
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const hasPage = pagesData !== undefined;
  const onRetryMore = useCallback(() => {
    if (hasPage) void fetchNextPage();
    else void refetchSelected();
  }, [hasPage, fetchNextPage, refetchSelected]);
  const votes = useMemo<Paged<RecordVoteRow>>(
    () => ({ items, status, onEndReached, onRetryMore }),
    [items, status, onEndReached, onRetryMore],
  );

  const quotes = useQuoteHistory(personId, shown);
  const { refetch: refetchRecordQuery } = recordQuery;
  const refetchRecord = useCallback(() => {
    void refetchRecordQuery();
  }, [refetchRecordQuery]);
  const reply = useReplyEditor({
    personId,
    enabled: shown && detail.viewer.isOwner,
    topics: record?.topics ?? NO_TOPICS,
    refetch: refetchRecord,
  });

  // After a report that placed a hold: the record, the enabled group's pages and the open quote
  // history, read again, so a held vote or measure reads Under review at once.
  const { refetch: refetchVotes } = votesPages;
  const { refetch: refetchLarger } = largerPages;
  const refetchHistory = quotes.refetch;
  const report = useRecordReportFlow({
    refetch: () => {
      refetchRecord();
      if (votesEnabled) void refetchVotes();
      if (largerEnabled) void refetchLarger();
      refetchHistory();
    },
  });

  const share = useRecordLinkShare();
  const { onShare } = share;
  const receiptShare = useMemo<ReceiptShare>(
    () => ({
      onShare: (itemUrl) => {
        onShare(itemUrl, name);
      },
    }),
    [onShare, name],
  );
  const fundingHref = useCallback(
    (each: { cycle: number; committees: readonly string[] }) => fundingTopicHref(slug, each),
    [slug],
  );
  const onOpenLink = useCallback((url: string) => {
    void links.openExternal(url);
  }, []);
  const onSelectBody = useCallback((next: string) => {
    setChosenBody(next);
  }, []);
  const onSelectGroup = useCallback(
    (next: Group) => {
      setChosenGroup(next);
    },
    [setChosenGroup],
  );
  const { refetch: refetchPerson } = personQuery;
  const onRefresh = useCallback(() => {
    void refetchPerson();
    if (shown) refetchRecord();
    if (votesEnabled || largerEnabled) void refetchSelected();
  }, [refetchPerson, shown, refetchRecord, votesEnabled, largerEnabled, refetchSelected]);

  // Focus, once (a refetch after a report never pages again or reopens the history). A vote pages
  // forward, and moves to the larger bills once, until its row is loaded or the list ends.
  const [triedLarger, setTriedLarger] = useState(false);
  const [voteDone, setVoteDone] = useState(false);
  const voteKey = focus?.param === 'vote' ? focus.value : null;
  const step =
    voteKey === null || voteDone || topic === null
      ? null
      : voteFocusStep({
          rollCallKey: voteKey,
          group,
          groupFromUrl: input.group !== null,
          largerCount,
          rows: items,
          status,
          triedLarger,
        });
  if (step === 'switchToLarger') {
    setTriedLarger(true);
    setChosenGroup('larger');
  } else if (step === 'found' || step === 'stop') {
    setVoteDone(true);
  }
  useEffect(() => {
    if (step === 'fetchMore') void fetchNextPage();
  }, [step, pagesData, fetchNextPage]);

  // An older statement than the current one lives in the topic's history: it opens there.
  const [quoteDone, setQuoteDone] = useState(false);
  const quoteKey = focus?.param === 'quote' ? focus.value : null;
  if (!quoteDone && quoteKey !== null && topic !== null) {
    setQuoteDone(true);
    if (quoteKey !== topic.ownWords?.reportTarget.targetKey) {
      quotes.history.onOpen(issueId);
    }
  }

  // The page's state: the person, then the record, then the topic and the rows' answers.
  if (personQuery.error !== null && answeredNotFound(personQuery.error)) {
    return { status: 'notFound' };
  }
  const personView = viewStateOf<PersonDetail | null>(
    [querySource(personQuery)],
    () => detail ?? null,
    online,
  );
  if (personView.status !== 'ready') {
    return personView;
  }
  if (personView.data === null) {
    return { status: 'loading' };
  }
  if (!shown) {
    return { status: 'notFound' };
  }
  if (recordQuery.error !== null && answeredNotFound(recordQuery.error)) {
    return { status: 'notFound' };
  }
  const recordView = viewStateOf<PersonRecord | null>(
    [querySource(recordQuery)],
    () => record ?? null,
    online,
  );
  if (recordView.status !== 'ready') {
    return recordView;
  }
  if (recordView.data === null || topic === null) {
    return recordView.data === null ? { status: 'loading' } : { status: 'notFound' };
  }
  // A body not shown or an unknown issue (E-REC-02).
  for (const pages of [votesPages, largerPages]) {
    if (pages.error !== null && answeredNotFound(pages.error)) {
      return { status: 'notFound' };
    }
  }
  const person = personView.data;
  return {
    status: 'ready',
    data: {
      person: {
        id: person.id,
        name: person.name,
        slug: person.slug,
        href: `/c/${person.slug}`,
        recordHref: `/c/${person.slug}/record`,
      },
      topic,
      bodies,
      bodyKey,
      onSelectBody,
      group,
      onSelectGroup,
      votes,
      footers: recordView.data.footers,
      measureHref,
      section: {
        personName: person.name,
        fundingHref,
        topicListHref,
        quoteHistory: quotes.history,
        reply,
        report,
        share: receiptShare,
        onOpenLink,
        methodHref: RECORD_METHOD_HREF,
        coverageHref: RECORD_COVERAGE_HREF,
      },
      shareMenu: share.menu,
      focus,
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onRefresh,
    },
    refreshing: personView.refreshing || recordView.refreshing,
    stale: !online,
  };
}
