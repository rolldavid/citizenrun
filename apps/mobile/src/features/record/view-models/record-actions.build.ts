import { isIssueId } from '@citizenrun/shared';
import type { ExecutiveActionRow, ExecutiveActionRowPage, PersonDetail } from '@citizenrun/shared';

import type { ViewState } from '@/lib/view-state';

import { recordShownFor } from './person-record.build';
import type { RecordActionsReadyData, RecordActionsViewModel } from './record-actions.types';

/** The route's query: `?issueId=` when it names an issue of the reference list, else null. */
export function recordActionsParams(params: { issueId?: string | string[] }): {
  issueId: string | null;
} {
  const raw = params.issueId;
  const issueId = typeof raw === 'string' ? raw : null;
  return { issueId: issueId !== null && isIssueId(issueId) ? issueId : null };
}

/** The rows of every page loaded, in the order sent: nothing is sorted, filtered or counted. */
export function actionItems(
  pages: { pages: readonly ExecutiveActionRowPage[] } | undefined,
): readonly ExecutiveActionRow[] {
  return (pages?.pages ?? []).flatMap((page) => page.items);
}

/**
 * SCR-c-slug-record-actions from the person's state (E-PPL-01, 404 already read as notFound) and the
 * first page's state (E-REC-12). A person with no page, a retired person or one whose Record does
 * not show is notFound, as is a list that answered 404.
 */
export function buildRecordActions(input: {
  person: ViewState<PersonDetail> | { status: 'notFound' };
  list: ViewState<null> | { status: 'notFound' };
  bind: Omit<RecordActionsReadyData, 'person'>;
}): RecordActionsViewModel {
  const { person, list } = input;
  if (person.status !== 'ready') {
    return person;
  }
  if (!recordShownFor(person.data)) {
    return { status: 'notFound' };
  }
  if (list.status !== 'ready') {
    return list;
  }
  const { name, slug } = person.data;
  return {
    status: 'ready',
    data: {
      person: { name, slug, href: `/c/${slug}`, recordHref: `/c/${slug}/record` },
      ...input.bind,
    },
    refreshing: person.refreshing || list.refreshing,
    stale: person.stale || list.stale,
  };
}
