import { useSyncExternalStore } from 'react';

import { sharesOpen } from '@/lib/shares-open';

// The one line after a person follows an office, which offers its seat to be shared: once in a visit,
// the first time, and never about a person, a vote or money.

let offered: string | null = null;
const listeners = new Set<() => void>();

function change(officeId: string | null): void {
  offered = officeId;
  for (const listener of [...listeners]) listener();
}

/** Asks for the line under the office just followed; the visit's first office alone gets it. */
export function offerSeat(officeId: string): void {
  if (offered === null && sharesOpen()) change(officeId);
}

/** Takes the line away, for the rest of the visit too. */
export function endSeatLine(): void {
  if (offered !== null) change('');
}

let leaving: ReturnType<typeof setTimeout> | null = null;

/** Follows the page that draws the line: it goes with the page, and stays where the page is only drawn anew. */
export function followSeatPage(): () => void {
  if (leaving !== null) clearTimeout(leaving);
  leaving = null;
  return () => {
    leaving = setTimeout(endSeatLine, 0);
  };
}

/** Test seam: a new visit. */
export function resetSeatLine(): void {
  change(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the line stands on this office's page. */
export function useSeatLine(officeId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => offered === officeId,
    () => false,
  );
}
