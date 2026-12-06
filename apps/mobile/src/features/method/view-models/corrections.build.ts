import type { CorrectionItem } from '@citizenrun/shared/api';

import type { Href, Paged } from '@/lib/view-models/common.types';

export type CorrectionsPagesFacts = {
  hasData: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
};

/** The list's paging status: the next page in flight, failed, none left, or ready for more. */
export function correctionsPagedStatus(q: CorrectionsPagesFacts): Paged<never>['status'] {
  if (!q.hasData) return 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

/** One change log entry with the page of its subject, as the server sent it. */
export function correctionEntry(item: CorrectionItem): { item: CorrectionItem; href: Href } {
  return { item, href: item.subject.href };
}
