import { useCallback, useEffect, useState } from 'react';

import { openingTab, personTabsOf } from '@/features/profile/view-models/person-tabs';
import type { PersonTab } from '@/features/profile/view-models/person-tabs';
import type { PersonReadyData } from '@/features/profile/view-models/person.types';

/**
 * How long the page waits for the first page of posts before it opens on what it already knows. A
 * slower answer fills the posts' own tab and moves nobody.
 */
export const OPENING_WAIT_MS = 1_000;

export type PersonTabState = {
  /** The open tab; null while it is not known yet which one the page opens on. */
  tab: PersonTab | null;
  /** The open tab, or the one the page opens on unless posts come: what stands round the tabs is its. */
  frame: PersonTab;
  /** The page opened on this tab by itself: the reader has pressed none. */
  opened: boolean;
  onChange: (tab: PersonTab) => void;
  /** Leaves a section the page opened on by itself and that did not come, for the filings. */
  onNothing: () => void;
};

type Choice = { of: string; tab: PersonTab; pressed: boolean };

/**
 * The open tab of a person's page. It is chosen once a person, when their first posts have answered
 * or failed, or after a moment without either; from then on only the reader changes it. The filings
 * wait as long for the office of the seat held, so their facts stand still once drawn. A tab whose
 * section is gone gives way to the one the page would open on now, and one whose request failed
 * before the reader pressed anything to the filings.
 */
export function usePersonTab(data: PersonReadyData, stale: boolean): PersonTabState {
  const { id } = data.person;
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [waited, setWaited] = useState<string | null>(null);
  const [nothing, setNothing] = useState<string | null>(null);

  const choice = chosen !== null && chosen.of === id ? chosen : null;
  const own = choice?.tab ?? null;
  // The filings are in the page's own answer, so nothing of theirs can fail.
  const opening =
    nothing === id && personTabsOf(data).includes('filings') ? 'filings' : openingTab(data);
  const answered =
    (data.posts !== null || data.onRetryPosts !== null) &&
    !(opening === 'filings' && data.seatPending);
  // With no connection nothing more is coming.
  const known = answered || stale || waited === id;
  if (own === null && known) {
    setChosen({ of: id, tab: opening, pressed: false });
  }
  const waiting = own === null && !known;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => {
      setWaited(id);
    }, OPENING_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waiting, id]);

  const onNothing = useCallback(() => {
    setNothing(id);
    // Chosen again, and by the same rule: the filings wait for the office of the seat here too.
    setChosen((now) => (now !== null && now.of === id && !now.pressed ? null : now));
  }, [id]);

  const tab = waiting ? null : own !== null && personTabsOf(data).includes(own) ? own : opening;
  return {
    tab,
    frame: tab ?? opening,
    opened: choice?.pressed !== true,
    onChange: (next) => {
      setChosen({ of: id, tab: next, pressed: true });
    },
    onNothing,
  };
}
