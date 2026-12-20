import { isIssueId } from '@citizenrun/shared';
import type { PersonQuote, PersonQuotePage, PersonRecord } from '@citizenrun/shared';
import {
  getGetPersonRecordQueryKey,
  getListPersonQuotesInfiniteQueryKey,
  listPersonQuotes,
  useListPersonQuotesInfinite,
} from '@citizenrun/shared/api';
import { line } from '@citizenrun/shared/record';
import type { InfiniteData, QueryClient, UseInfiniteQueryResult } from '@tanstack/react-query';

import { QUOTES_PAGE_SIZE } from '../view-models/constants';

import { holdQuery, useRecordSharing } from './hold-query';

/** A current quote appears both in the record and in paged quote histories. */
export function holdRecordQuote(client: QueryClient, personId: string, targetKey: string): void {
  const matches = (quote: PersonQuote) =>
    quote.reportTarget.targetType === 'person_quote' &&
    quote.reportTarget.targetKey === targetKey &&
    (!quote.underReview || quote.quote !== '' || quote.line.template !== 'record.under_review');
  const redact = (quote: PersonQuote): PersonQuote =>
    matches(quote)
      ? { ...quote, quote: '', line: line('record.under_review', {}), underReview: true }
      : quote;
  const cache = client.getQueryCache();
  const record = cache.find({ queryKey: getGetPersonRecordQueryKey(personId) });
  if (record) {
    holdQuery<PersonRecord>(client, record, (data) => {
      if (!data.topics.some(({ ownWords }) => ownWords && matches(ownWords))) return data;
      return {
        ...data,
        topics: data.topics.map((topic) =>
          topic.ownWords ? { ...topic, ownWords: redact(topic.ownWords) } : topic,
        ),
      };
    });
  }
  const queryKey = getListPersonQuotesInfiniteQueryKey(personId);
  for (const query of cache.findAll({ queryKey })) {
    holdQuery<InfiniteData<PersonQuotePage>>(client, query, (data) => {
      if (!data.pages.some((page) => page.items.some(matches))) return data;
      return {
        ...data,
        pages: data.pages.map((page) => ({ ...page, items: page.items.map(redact) })),
      };
    });
  }
}

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-REC-08: one topic's quotes for a person, newest first, 20 at a time. Disabled while no topic is
 * open; the end is a page whose nextCursor is null.
 */
export function usePersonQuotesPages(input: {
  personId: string | null;
  issueId: string | null;
  enabled: boolean;
}): UseInfiniteQueryResult<InfiniteData<PersonQuotePage, string | undefined>> {
  const { personId, issueId } = input;
  // A topic id the API would refuse is never asked for.
  const topic = issueId !== null && isIssueId(issueId) ? issueId : undefined;
  const params =
    topic === undefined ? { limit: QUOTES_PAGE_SIZE } : { issueId: topic, limit: QUOTES_PAGE_SIZE };
  return useListPersonQuotesInfinite<InfiniteData<PersonQuotePage, string | undefined>, Error>(
    personId ?? '',
    params,
    {
      query: {
        structuralSharing: useRecordSharing(
          getListPersonQuotesInfiniteQueryKey(personId ?? '', params),
        ),
        enabled: input.enabled && personId !== null && topic !== undefined,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
        queryFn: async ({ client, signal, pageParam }) => {
          const page = await listPersonQuotes(
            personId ?? '',
            pageParam === undefined ? params : { ...params, cursor: pageParam },
            { signal },
          );
          // Reconcile each new page even if a later cursor in this refresh fails.
          if (!signal.aborted && personId !== null) {
            for (const quote of page.items) {
              if (quote?.underReview)
                holdRecordQuote(client, personId, quote.reportTarget.targetKey);
            }
          }
          return page;
        },
      },
    },
  );
}
