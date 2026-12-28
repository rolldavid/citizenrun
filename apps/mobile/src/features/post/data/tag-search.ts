import type { OfficeSummary, SearchResult, UserSummary } from '@citizenrun/shared';
import { useSearch } from '@citizenrun/shared/api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { personOfficeOf } from '@/lib/view-models/person-office';

import {
  mergeTagResults,
  TAG_SEARCH_MIN_CHARS,
  tagPickerStatus,
  tagQueryOf,
} from '../view-models/create.build';
import type { TagResult } from '../view-models/create.types';

export const TAG_SEARCH_DEBOUNCE_MS = 300; // PC6B-22's search wait, reused
export { TAG_SEARCH_MIN_CHARS };
export const TAG_SEARCH_LIMIT = 10;

export type TagSearch = {
  status: 'idle' | 'loading' | 'ready' | 'empty';
  results: readonly TagResult[];
  onQueryChange: (text: string) => void;
};

/** The text a search is asked with; '' below the minimum. */
function searchTextOf(raw: string): string {
  const text = tagQueryOf(raw);
  return text.length < TAG_SEARCH_MIN_CHARS ? '' : text;
}

type Answer = { settled: boolean; items: SearchResult['items'] };

const NO_ITEMS: SearchResult['items'] = [];

/** A query that failed or was refused counts as an answer with no items. */
function answerOf(query: { data: SearchResult | undefined; status: string }): Answer {
  if (query.status === 'error') return { settled: true, items: NO_ITEMS };
  if (query.data === undefined) return { settled: false, items: NO_ITEMS };
  return { settled: true, items: query.data.items };
}

function officesOf(items: SearchResult['items']): OfficeSummary[] {
  return items.flatMap((item) => (item.kind === 'office' ? [item.office] : []));
}

function peopleOf(items: SearchResult['items']): Parameters<typeof mergeTagResults>[1] {
  return items.flatMap((item) =>
    item.kind === 'person' ? [{ person: item.person, office: personOfficeOf(item) }] : [],
  );
}

function usersOf(items: SearchResult['items']): UserSummary[] {
  return items.flatMap((item) => (item.kind === 'user' ? [item.user] : []));
}

/**
 * The tag picker's search (E-EXP-04): offices, then people, then accounts, one query each with the
 * same debounced text. The typed text lives in component state and the query key only; nothing is
 * retried on its own.
 */
export function useTagSearch(): TagSearch {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enabled = text !== '';

  const options = {
    query: { enabled, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
  } as const;
  const officeQuery = useSearch<SearchResult>(
    { q: text, type: 'office', limit: TAG_SEARCH_LIMIT },
    options,
  );
  const personQuery = useSearch<SearchResult>(
    { q: text, type: 'person', limit: TAG_SEARCH_LIMIT },
    options,
  );
  const userQuery = useSearch<SearchResult>(
    { q: text, type: 'user', limit: TAG_SEARCH_LIMIT },
    options,
  );

  const onQueryChange = useCallback((raw: string) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const next = searchTextOf(raw);
    if (next === '') {
      setText('');
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      setText(next);
    }, TAG_SEARCH_DEBOUNCE_MS);
  }, []);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const officeAnswer = answerOf(officeQuery);
  const personAnswer = answerOf(personQuery);
  const userAnswer = answerOf(userQuery);
  const found = useMemo(() => {
    const offices = officesOf(officeAnswer.items);
    const people = peopleOf(personAnswer.items);
    const users = usersOf(userAnswer.items);
    return {
      results: mergeTagResults(offices, people, users),
      counts: [offices.length, mergeTagResults([], people, []).length, users.length],
    };
  }, [officeAnswer.items, personAnswer.items, userAnswer.items]);

  const answers = [officeAnswer, personAnswer, userAnswer];
  const status = tagPickerStatus(
    answers.map((answer, index) => ({
      isPending: !answer.settled,
      count: answer.settled ? (found.counts[index] ?? 0) : null,
    })),
    text,
  );
  return { status, results: status === 'ready' ? found.results : [], onQueryChange };
}
