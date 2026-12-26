import { ISSUE_IDS, isIssueId } from '@citizenrun/shared';
import type { PersonVoteRowPage, RecordVoteRow, RecordVoteRowPage } from '@citizenrun/shared';
import {
  getListPersonRecordVotesInfiniteQueryKey,
  getListPersonVotesInfiniteQueryKey,
  listPersonRecordVotes,
  listPersonVotes,
  useListPersonRecordVotesInfinite,
  useListPersonVotesInfinite,
} from '@citizenrun/shared/api';
import type { ReportTarget } from '@citizenrun/shared/api';
import type {
  InfiniteData,
  QueryClient,
  QueryKey,
  UseInfiniteQueryResult,
} from '@tanstack/react-query';

import { RECORD_VOTES_PAGE_SIZE } from '../view-models/constants';

import { useRecordSharing } from './hold-query';
import { forgetRecordHolds, holdRecordVotes } from './vote-holds';

type VotePages = InfiniteData<RecordVoteRowPage, string | undefined>;
type AllVotePages = InfiniteData<PersonVoteRowPage, string | undefined>;

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/** Notes which of a page's rows are held and which are not, for the counts they belong to. */
function noteHolds(client: QueryClient, personId: string, rows: readonly RecordVoteRow[]): void {
  const targets: ReportTarget[] = [];
  const open: ReportTarget[] = [];
  for (const row of rows) {
    if (!row.underReview) {
      open.push(...row.reportTargets);
      continue;
    }
    // Only a held member vote loses its option. A held measure loses
    // its label target, so identify it by the measure key on the row.
    if (row.option === null) {
      const vote = row.reportTargets.find((item) => item.targetType === 'member_vote');
      if (vote) targets.push(vote);
    } else {
      targets.push({ targetType: 'measure_label', targetKey: row.measure.key });
    }
  }
  forgetRecordHolds(client, open);
  holdRecordVotes(client, personId, targets, 'read');
}

/**
 * E-REC-02: one group of a topic's receipts for a person, newest first as sent, 20 at a time.
 * `bodyKey` is sent only when given (a person with two or more bodies shown). Disabled until the
 * person is known; a topic id the API would refuse is never asked for.
 */
export function usePersonRecordVotesPages(input: {
  personId: string | null;
  issueId: string;
  bodyKey: string | null;
  group: 'votes' | 'larger';
  enabled: boolean;
}): UseInfiniteQueryResult<VotePages> & { queryKey: QueryKey } {
  const { personId, issueId, bodyKey, group } = input;
  const topic = isIssueId(issueId) ? issueId : null;
  const params =
    bodyKey === null
      ? { group, limit: RECORD_VOTES_PAGE_SIZE }
      : { bodyKey, group, limit: RECORD_VOTES_PAGE_SIZE };
  const queryKey = getListPersonRecordVotesInfiniteQueryKey(
    personId ?? '',
    topic ?? ISSUE_IDS[0],
    params,
  );
  return useListPersonRecordVotesInfinite<VotePages, Error>(
    personId ?? '',
    topic ?? ISSUE_IDS[0],
    params,
    {
      query: {
        structuralSharing: useRecordSharing(queryKey),
        enabled: input.enabled && personId !== null && topic !== null,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
        queryFn: async ({ client, signal, pageParam }) => {
          const page = await listPersonRecordVotes(
            personId ?? '',
            topic ?? ISSUE_IDS[0],
            pageParam === undefined ? params : { ...params, cursor: pageParam },
            { signal },
          );
          if (!signal.aborted && personId !== null) {
            noteHolds(client, personId, page.items);
          }
          return page;
        },
      },
    },
  );
}

/**
 * E-REC-16: all of a person's votes, with or without a topic, newest first as sent, 20 at a time.
 * `vote` starts the list at that vote where it holds it. The record page and the list's own page ask
 * for the same first page, so one read serves both. Disabled until the person is known.
 */
export function usePersonVotesPages(input: {
  personId: string | null;
  vote: string | null;
  enabled: boolean;
}): UseInfiniteQueryResult<AllVotePages> & { queryKey: QueryKey } {
  const { personId, vote } = input;
  const params =
    vote === null ? { limit: RECORD_VOTES_PAGE_SIZE } : { vote, limit: RECORD_VOTES_PAGE_SIZE };
  const queryKey = getListPersonVotesInfiniteQueryKey(personId ?? '', params);
  return useListPersonVotesInfinite<AllVotePages, Error>(personId ?? '', params, {
    query: {
      structuralSharing: useRecordSharing(queryKey),
      enabled: input.enabled && personId !== null,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
      queryFn: async ({ client, signal, pageParam }) => {
        const page = await listPersonVotes(
          personId ?? '',
          pageParam === undefined ? params : { ...params, cursor: pageParam },
          { signal },
        );
        if (!signal.aborted && personId !== null) noteHolds(client, personId, page.items);
        return page;
      },
    },
  });
}
