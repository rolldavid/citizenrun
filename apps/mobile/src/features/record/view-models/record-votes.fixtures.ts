import type { PersonVoteRow } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import type { Paged } from '@/lib/view-models/common.types';

import { DANA, LEE } from './record-fixture-builders';
import type { FixturePerson } from './record-fixture-builders';
import { allVotesHref } from './record-section.build';
import {
  COUNCIL_VOTES,
  HELD_VOTE,
  KINDS_OF_VOTES,
  NEWER_VOTE,
  SENATOR_VOTES,
  WORKED_OUT_VOTES,
} from './__fixtures__/vote-rows';
import type { RecordVotesReadyData, RecordVotesViewModel } from './record-votes.types';

// SCR-c-slug-record-votes' states: all votes of an invented senator and of an invented town council
// member, newest first as E-REC-16 sends them.

function ready(
  person: FixturePerson,
  items: readonly PersonVoteRow[],
  status: Paged<PersonVoteRow>['status'] = 'end',
  over: Partial<RecordVotesReadyData> & { stale?: boolean } = {},
): RecordVotesViewModel {
  const { stale = false, ...rest } = over;
  return {
    status: 'ready',
    data: {
      person: {
        name: person.name,
        slug: person.slug,
        href: `/c/${person.slug}`,
        recordHref: `/c/${person.slug}/record`,
      },
      votes: { items, status, onEndReached: noop, onRetryMore: noop },
      olderUnlisted: false,
      fromVote: null,
      newestHref: allVotesHref(person.slug),
      onRefresh: noop,
      ...rest,
    },
    refreshing: false,
    stale,
  };
}

export const recordVotesLoading: RecordVotesViewModel = { status: 'loading' };

// A senator: votes with a topic and without one, and an earlier office's.
export const recordVotesReady: RecordVotesViewModel = ready(DANA, SENATOR_VOTES);

// The same senator where the record holds older votes than the list, and no vote has a topic yet.
export const recordVotesOlder: RecordVotesViewModel = ready(
  DANA,
  SENATOR_VOTES.map((vote) => ({ ...vote, topic: null, label: null, counted: null })),
  'end',
  { olderUnlisted: true },
);

// Votes on procedure and lopsided ones: their kind is a tag.
export const recordVotesKinds: RecordVotesViewModel = ready(DANA, KINDS_OF_VOTES);

// A town council member: no vote has a topic.
export const recordVotesCouncil: RecordVotesViewModel = ready(LEE, COUNCIL_VOTES);

// The same council member where the record gives the result of a vote and not who voted how.
export const recordVotesWorkedOut: RecordVotesViewModel = ready(LEE, WORKED_OUT_VOTES);

export const recordVotesHeld: RecordVotesViewModel = ready(DANA, [HELD_VOTE, ...SENATOR_VOTES]);

// Opened at a vote: the list starts there.
export const recordVotesFromVote: RecordVotesViewModel = ready(LEE, COUNCIL_VOTES.slice(2), 'end', {
  fromVote: COUNCIL_VOTES[2]?.rollCallKey ?? null,
});

export const recordVotesLoadingMore: RecordVotesViewModel = ready(
  LEE,
  COUNCIL_VOTES,
  'loadingMore',
);

export const recordVotesMoreFailed: RecordVotesViewModel = ready(LEE, COUNCIL_VOTES, 'moreFailed');

export const recordVotesNewerLines: RecordVotesViewModel = ready(DANA, [NEWER_VOTE]);

export const recordVotesLoggedOut: RecordVotesViewModel = ready(DANA, SENATOR_VOTES, 'end', {});

export const recordVotesStale: RecordVotesViewModel = ready(DANA, SENATOR_VOTES, 'end', {
  stale: true,
});

// A person whose record shows and who has no vote listed.
export const recordVotesEmpty: RecordVotesViewModel = ready(DANA, []);

export const recordVotesError: RecordVotesViewModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const recordVotesOffline: RecordVotesViewModel = { status: 'offline', onRetry: noop };

export const recordVotesNotFound: RecordVotesViewModel = { status: 'notFound' };
