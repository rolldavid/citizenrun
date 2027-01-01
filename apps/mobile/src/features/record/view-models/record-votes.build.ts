import type { PersonDetail, PersonVoteRow, PersonVoteRowPage } from '@citizenrun/shared';

import { searchParamOf } from '@/lib/navigation';
import type { ViewState } from '@/lib/view-state';

import { recordShownFor } from './person-record.build';
import { allVotesHref } from './record-section.build';
import type { RecordVotesReadyData, RecordVotesViewModel } from './record-votes.types';

/** The route's query: `?vote=` as given, a roll call's key, else null. */
export function recordVotesParams(params: { vote?: string | string[] }): { vote: string | null } {
  return { vote: searchParamOf(params.vote) };
}

/** The rows of every page loaded, in the order sent: nothing is sorted, filtered or counted. */
export function voteItems(
  pages: { pages: readonly PersonVoteRowPage[] } | undefined,
): readonly PersonVoteRow[] {
  return (pages?.pages ?? []).flatMap((page) => page.items);
}

/** What the list's last page says of older votes; false until it is loaded. */
export function olderUnlistedOf(
  pages: { pages: readonly PersonVoteRowPage[] } | undefined,
): boolean {
  return pages?.pages.at(-1)?.olderUnlisted === true;
}

/**
 * SCR-c-slug-record-votes from the person's state (E-PPL-01, 404 already read as notFound) and the
 * first page's state (E-REC-16). A person with no page, a retired person or one whose Record does
 * not show is notFound, as is a list that answered 404. The list starts at the vote the address
 * names only when that vote is its first row.
 */
export function buildRecordVotes(input: {
  person: ViewState<PersonDetail> | { status: 'notFound' };
  list: ViewState<null> | { status: 'notFound' };
  vote: string | null;
  bind: Omit<RecordVotesReadyData, 'person' | 'fromVote' | 'newestHref'>;
}): RecordVotesViewModel {
  const { person, list, vote, bind } = input;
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
      fromVote: vote !== null && bind.votes.items[0]?.rollCallKey === vote ? vote : null,
      newestHref: allVotesHref(slug),
      ...bind,
    },
    refreshing: person.refreshing || list.refreshing,
    stale: person.stale || list.stale,
  };
}
