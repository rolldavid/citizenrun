import { ISSUE_IDS, isIssueId } from '@citizenrun/shared';
import type { IssueId } from '@citizenrun/shared';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';

import { supportHref, useRecordReportFlow } from '@/features/record';
import { searchParamOf } from '@/lib/navigation';
import { useIsOnline } from '@/lib/view-models/query';

import { useMoneyMethodQuery } from '../data/money-method';
import { useRecordCoverageQuery } from '../data/record-coverage';
import { useRubricQuery } from '../data/rubric';
import { useTopicListPages } from '../data/topic-list';

import {
  howWeCountStatus,
  methodPart,
  methodReadOf,
  parseMethodAnchor,
  toTopicListState,
  topicOfAnchor,
} from './how-we-count.build';
import type { HowWeCountViewModel, TopicListItem, TopicListState } from './how-we-count.types';

const CORRECTIONS_HREF = '/corrections';
const NONE_OPENED: ReadonlySet<IssueId> = new Set();

type TopicPages = ReturnType<typeof useTopicListPages>;
type Basis = { item: TopicListItem | null; issueId: string | null };

const NO_BASIS: Basis = { item: null, issueId: null };

function committeeHref(fecId: string): string {
  return `/committees/${fecId}`;
}

/** The next page of an opened list; when no page has arrived, the first page again. */
function moreOf(pages: TopicPages): () => void {
  return () => {
    if (pages.isFetching) {
      return;
    }
    if ((pages.data?.pages.length ?? 0) === 0) {
      void pages.refetch();
    } else if (pages.hasNextPage) {
      void pages.fetchNextPage();
    }
  };
}

// SCR-how-we-count: E-FND-04, E-REC-04 and E-REC-07, and E-FND-05 for each topic the reader opens.
export function useHowWeCountViewModel(): HowWeCountViewModel {
  const money = useMoneyMethodQuery();
  const rubric = useRubricQuery();
  const coverage = useRecordCoverageQuery();
  const online = useIsOnline();
  // The router hands the URL's hash over as the parameter '#', on every platform.
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const anchor = parseMethodAnchor(searchParamOf(params['#']));

  const [opened, setOpened] = useState<ReadonlySet<IssueId>>(NONE_OPENED);
  const [basis, setBasis] = useState<Basis>(NO_BASIS);

  // One E-FND-05 hook per issue, always called, in a fixed order; each reads only once opened.
  const open = (issueId: IssueId): boolean => opened.has(issueId);
  const lists: Readonly<Record<IssueId, TopicPages>> = {
    'rent-housing': useTopicListPages('rent-housing', open('rent-housing')),
    'utility-bills': useTopicListPages('utility-bills', open('utility-bills')),
    'data-centers-ai': useTopicListPages('data-centers-ai', open('data-centers-ai')),
    climate: useTopicListPages('climate', open('climate')),
    'corporate-subsidies': useTopicListPages('corporate-subsidies', open('corporate-subsidies')),
    'property-taxes': useTopicListPages('property-taxes', open('property-taxes')),
    'wages-workers': useTopicListPages('wages-workers', open('wages-workers')),
    'policing-justice': useTopicListPages('policing-justice', open('policing-justice')),
    healthcare: useTopicListPages('healthcare', open('healthcare')),
    'medicare-for-all': useTopicListPages('medicare-for-all', open('medicare-for-all')),
    schools: useTopicListPages('schools', open('schools')),
    'water-land': useTopicListPages('water-land', open('water-land')),
    transit: useTopicListPages('transit', open('transit')),
    'voting-access': useTopicListPages('voting-access', open('voting-access')),
    'money-in-politics': useTopicListPages('money-in-politics', open('money-in-politics')),
    nominations: useTopicListPages('nominations', open('nominations')),
    'public-money': useTopicListPages('public-money', open('public-money')),
    'defund-israel': useTopicListPages('defund-israel', open('defund-israel')),
    'foreign-wars': useTopicListPages('foreign-wars', open('foreign-wars')),
  };

  const onOpenTopic = useCallback((issueId: string) => {
    if (!isIssueId(issueId)) {
      return;
    }
    setOpened((current) => (current.has(issueId) ? current : new Set([...current, issueId])));
  }, []);

  const onOpenBasis = useCallback((item: TopicListItem, issueId: string) => {
    setBasis({ item, issueId });
  }, []);
  const onCloseBasis = useCallback(() => {
    setBasis((current) => (current === NO_BASIS ? current : NO_BASIS));
  }, []);

  // A reader who followed "See the list" lands on the open list: a topic anchor opens its list once,
  // when the money part holds that topic. Adjusted while rendering, the way React keeps state in
  // step with a changed value.
  const anchorTopic = topicOfAnchor(anchor);
  const [anchorOpened, setAnchorOpened] = useState<IssueId | null>(null);
  if (
    anchorTopic !== null &&
    anchorOpened !== anchorTopic &&
    (money.data?.topics ?? []).some((topic) => topic.issueId === anchorTopic)
  ) {
    setAnchorOpened(anchorTopic);
    setOpened((current) =>
      current.has(anchorTopic) ? current : new Set([...current, anchorTopic]),
    );
  }

  const openedLists = ISSUE_IDS.filter((issueId) => opened.has(issueId)).map(
    (issueId) => lists[issueId],
  );
  const refetchLists = (): void => {
    for (const pages of openedLists) {
      void pages.refetch();
    }
  };
  // A report that placed a hold reads the placement as under review at once.
  const report = useRecordReportFlow({
    refetch: () => {
      void money.refetch();
      refetchLists();
    },
  });
  const onRefresh = (): void => {
    void money.refetch();
    void rubric.refetch();
    void coverage.refetch();
    refetchLists();
  };

  const moneyRead = methodReadOf(money);
  const rubricRead = methodReadOf(rubric);
  const coverageRead = methodReadOf(coverage);
  const reads = [moneyRead, rubricRead, coverageRead];
  switch (howWeCountStatus(reads, online)) {
    case 'notFound':
      return { status: 'notFound' };
    case 'loading':
      return { status: 'loading' };
    case 'offline':
      return { status: 'offline', onRetry: onRefresh };
    case 'error': {
      const failed = reads.find((read) => read.kind === 'error');
      return {
        status: 'error',
        code: failed?.kind === 'error' ? failed.code : 'unavailable',
        onRetry: onRefresh,
      };
    }
    case 'ready':
      break;
  }

  const topicLists: Record<string, TopicListState> = {};
  for (const issueId of ISSUE_IDS) {
    if (!opened.has(issueId)) {
      continue;
    }
    const pages = lists[issueId];
    topicLists[issueId] = {
      ...toTopicListState({
        pages: pages.data?.pages ?? [],
        isPending: pages.isPending,
        isError: pages.isError,
        isFetchingNextPage: pages.isFetchingNextPage,
        isFetchNextPageError: pages.isFetchNextPageError,
        hasNextPage: pages.hasNextPage,
      }),
      onMore: moreOf(pages),
    };
  }

  const queries = [money, rubric, coverage];
  return {
    status: 'ready',
    data: {
      money: methodPart(moneyRead, {
        fetching: money.fetchStatus === 'fetching',
        online,
        onRetry: () => void money.refetch(),
      }),
      rubric: methodPart(rubricRead, {
        fetching: rubric.fetchStatus === 'fetching',
        online,
        onRetry: () => void rubric.refetch(),
      }),
      coverage: methodPart(coverageRead, {
        fetching: coverage.fetchStatus === 'fetching',
        online,
        onRetry: () => void coverage.refetch(),
      }),
      topicLists,
      onOpenTopic,
      committeeHref,
      correctionsHref: CORRECTIONS_HREF,
      supportHref: supportHref(),
      anchor,
      basis: {
        item: basis.item,
        issueId: basis.issueId,
        onOpen: onOpenBasis,
        onClose: onCloseBasis,
      },
      report,
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onRefresh,
    },
    refreshing: queries.some(
      (query) => query.data !== undefined && query.fetchStatus === 'fetching',
    ),
    stale: !online,
  };
}
