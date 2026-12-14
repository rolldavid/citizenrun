import type { SearchResult } from '@citizenrun/shared';
import { useSearch } from '@citizenrun/shared/api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { TagResult } from '../view-models/create.types';

export const TAG_SEARCH_DEBOUNCE_MS = 300; // PC6B-22's search wait, reused
export const TAG_SEARCH_MIN_CHARS = 2;
export const TAG_SEARCH_LIMIT = 10;

export type TagSearch = {
  status: 'idle' | 'loading' | 'ready' | 'empty';
  results: readonly TagResult[];
  onQueryChange: (text: string) => void;
};

/** The text a search is asked with: trimmed, with one leading `@` removed; '' below the minimum. */
function searchTextOf(raw: string): string {
  const trimmed = raw.trim();
  const text = trimmed.startsWith('@') ? trimmed.slice(1).trim() : trimmed;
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
 * The tag picker's search (E-EXP-04): offices, then accounts; people are not offered yet. The typed text
 * lives in component state and the query key only; nothing is retried on its own.
 */
export function useTagSearch(): TagSearch {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enabled = text !== '';

  const options = {
    query: { enabled, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
  } as const;
  const offices = useSearch<SearchResult>(
    { q: text, type: 'office', limit: TAG_SEARCH_LIMIT },
    options,
  );
  const users = useSearch<SearchResult>(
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

  const officeAnswer = answerOf(offices);
  const userAnswer = answerOf(users);
  const results = useMemo<readonly TagResult[]>(() => {
    if (!enabled) return [];
    const found: TagResult[] = [];
    for (const item of officeAnswer.items) {
      if (item.kind === 'office') found.push({ kind: 'office', office: item.office });
    }
    for (const item of userAnswer.items) {
      if (item.kind === 'user') found.push({ kind: 'user', user: item.user });
    }
    return found;
  }, [enabled, officeAnswer.items, userAnswer.items]);

  let status: TagSearch['status'] = 'idle';
  if (enabled) {
    if (!officeAnswer.settled || !userAnswer.settled) status = 'loading';
    else status = results.length > 0 ? 'ready' : 'empty';
  }
  return { status, results: status === 'loading' ? [] : results, onQueryChange };
}
