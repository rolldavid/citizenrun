import { useEffect, useRef, useState } from 'react';

import type { ExploreSearch } from '../view-models/explore.types';

import { firstResult, isAnswered, openResult } from './search-rows';

/**
 * Enter in the search field: it opens the first result for the text in the field. Pressed before
 * that answer is there it is kept, and the result opens as the answer arrives; it is let go of when
 * the text changes, the field loses the focus, the question fails or nothing was found.
 */
export function useEnterOpens(
  search: ExploreSearch,
  choice: string,
  text: string,
  /** A search is asked for this text; for any other Enter does nothing. */
  searched: boolean,
): {
  /** Enter was pressed and its answer is on its way. */
  waits: boolean;
  onEnter: () => void;
  letGo: () => void;
} {
  // The text Enter was pressed on: what opens the result, and what the field shows of it.
  const kept = useRef<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const asked = text.trim();
  const settled = isAnswered(search, text);

  const keep = (next: string | null): void => {
    kept.current = next;
    setShown(next);
  };
  const openFirst = (): void => {
    const first = firstResult(search, choice, text);
    if (first !== null) openResult(search, first);
  };

  useEffect(() => {
    if (kept.current === null || !settled) return;
    const isOwn = kept.current === asked;
    kept.current = null;
    if (isOwn) openFirst();
  });

  return {
    waits: shown !== null && shown === asked && !settled,
    onEnter: () => {
      if (settled) {
        openFirst();
      } else {
        keep(searched ? asked : null);
      }
    },
    letGo: () => {
      keep(null);
    },
  };
}
