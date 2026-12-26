import { useEffect, useState } from 'react';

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
  onChange: (tab: PersonTab) => void;
};

/**
 * The open tab of a person's page. It is chosen once a person, when their first posts have answered
 * or failed, or after a moment without either; from then on only the reader changes it. The filings
 * wait as long for the office of the seat held, so their facts stand still once drawn. A tab whose
 * section is gone gives way to the one the page would open on now.
 */
export function usePersonTab(data: PersonReadyData, stale: boolean): PersonTabState {
  const { id } = data.person;
  const [chosen, setChosen] = useState<{ of: string; tab: PersonTab } | null>(null);
  const [waited, setWaited] = useState<string | null>(null);

  const own = chosen !== null && chosen.of === id ? chosen.tab : null;
  const opening = openingTab(data);
  const answered =
    (data.posts !== null || data.onRetryPosts !== null) &&
    !(opening === 'filings' && data.seatPending);
  // With no connection nothing more is coming.
  const known = answered || stale || waited === id;
  if (own === null && known) {
    setChosen({ of: id, tab: opening });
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

  const tab = waiting ? null : own !== null && personTabsOf(data).includes(own) ? own : opening;
  return {
    tab,
    frame: tab ?? opening,
    onChange: (next) => {
      setChosen({ of: id, tab: next });
    },
  };
}
