import type { RecordCoverage, Rubric, TopicMoneyList } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared/api';

import type { PublicPageChrome, RecordReportFlow, SectionState } from '@/features/record';
import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

/** One committee of a topic's list (E-FND-05). */
export type TopicListItem = TopicMoneyList['items'][number];

/** One opened topic's list, read 50 at a time. */
export type TopicListState = {
  list: TopicMoneyList | null; // the first page's header with every loaded page's items in order; null before the first page
  status: 'loading' | 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  onMore: () => void; // the next page; when no page arrived, the first page again
};

// SCR-how-we-count
export type HowWeCountViewModel =
  | ViewState<{
      money: SectionState<MoneyMethod> | null; // null: E-FND-04 answered 404 (funding_on off)
      rubric: SectionState<Rubric> | null; // null: E-REC-04 answered 404 (records_on off)
      coverage: SectionState<RecordCoverage> | null; // null: E-REC-07 answered 404
      topicLists: Readonly<Record<string, TopicListState>>; // by issue id, only the opened topics
      onOpenTopic: (issueId: string) => void; // opens the topic and reads its first page of E-FND-05
      committeeHref: (fecId: string) => Href; // '/committees/<fecId>'
      correctionsHref: Href; // '/corrections'
      supportHref: string; // the correction form, built as RecordReportFlow.supportHref is
      anchor: string | null; // the URL hash without '#': one of METHOD_ANCHORS or 'topic-<issueId>'
      basis: {
        // C-BasisSheet
        item: TopicListItem | null;
        issueId: string | null; // the list the item was opened from, whose neutral name the sheet shows
        onOpen: (item: TopicListItem, issueId: string) => void;
        onClose: () => void;
      };
      report: RecordReportFlow;
      publicPage: PublicPageChrome | null;
      onRefresh: () => void;
    }>
  | { status: 'notFound' };
