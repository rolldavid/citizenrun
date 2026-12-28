import type { SearchResult } from '@citizenrun/shared';
import { useSearch } from '@citizenrun/shared/api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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

/**
 * The tag picker's search (E-EXP-04): offices, people and accounts in the API's order, then the
 * accounts a search of everything leaves out, for a text that begins as a question does: "will". Both
 * queries have the same debounced text, which lives in component state and the query key only; nothing
 * is retried on its own.
 */
export function useTagSearch(): TagSearch {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enabled = text !== '';

  const options = {
    query: { enabled, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
  } as const;
  const allQuery = useSearch<SearchResult>(
    { q: text, type: 'all', limit: TAG_SEARCH_LIMIT },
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

  const allAnswer = answerOf(allQuery);
  const userAnswer = answerOf(userQuery);
  const results = useMemo(
    () => mergeTagResults([...allAnswer.items, ...userAnswer.items]),
    [allAnswer.items, userAnswer.items],
  );

  const status = tagPickerStatus(
    [allAnswer, userAnswer].map(({ settled }) => ({
      isPending: !settled,
      count: settled ? results.length : null,
    })),
    text,
  );
  return { status, results: status === 'ready' ? results : [], onQueryChange };
}
