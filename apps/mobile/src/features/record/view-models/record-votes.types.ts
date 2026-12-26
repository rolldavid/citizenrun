import type { ErrorCode, PersonVoteRow } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { RecordReportFlow } from './shared.types';

export type RecordVotesReadyData = {
  person: { name: string; slug: string; href: Href; recordHref: Href };
  votes: Paged<PersonVoteRow>; // E-REC-16's pages, newest first, in the order sent
  fromVote: string | null; // the vote the address names, when the list starts at it
  newestHref: Href; // the same list from its newest vote
  report: RecordReportFlow;
  onOpenLink: (url: string) => void; // links.openExternal
  onRefresh: () => void;
};

/** SCR-c-slug-record-votes. notFound: no such person, a person whose Record does not show, or E-REC-16's 404. */
export type RecordVotesViewModel = ViewState<RecordVotesReadyData> | { status: 'notFound' };

/**
 * The newest votes on the Record section, from E-REC-16's first page. null: nothing is drawn, with
 * no body shown, no vote listed or the list not sent. `failed` has the code, or null offline.
 */
export type RecentVotes =
  | { status: 'loading' }
  | { status: 'failed'; code: ErrorCode | null; onRetry: () => void }
  | { status: 'ready'; rows: readonly PersonVoteRow[]; href: Href }
  | null;
