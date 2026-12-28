import { useSyncExternalStore } from 'react';

import { sharesOpen } from '@/lib/shares-open';

// The one line after a person follows an office, which offers its seat to be shared: once in a visit,
// and never about a person, a vote or money. A follow asks for it; only a page that draws it spends it,
// so a follow in the feed or of an office nobody can file for leaves it to the next one.

type Line = {
  /** The office the line is asked for; null for none. */
  asked: string | null;
  /** The office whose page drew the line: the visit's one chance is spent there. */
  drawnOn: string | null;
};

const NONE: Line = { asked: null, drawnOn: null };

let line = NONE;
const listeners = new Set<() => void>();

function change(next: Partial<Line>): void {
  line = { ...line, ...next };
  for (const listener of [...listeners]) listener();
}

/** Asks for the line under the office just followed, until it was drawn once in the visit. */
export function offerSeat(officeId: string): void {
  if (line.drawnOn === null && sharesOpen()) change({ asked: officeId });
}

/** Takes the line away: its office is no longer followed, or its page has gone. */
export function endSeatLine(): void {
  if (line.asked !== null) change({ asked: null });
}

let leaving: ReturnType<typeof setTimeout> | null = null;

/** Follows the page that draws the line: it goes with the page, and stays where the page is only drawn anew. */
export function followSeatPage(officeId: string): () => void {
  if (leaving !== null) clearTimeout(leaving);
  leaving = null;
  change({ drawnOn: officeId });
  return () => {
    leaving = setTimeout(endSeatLine, 0);
  };
}

/** Test seam: a new visit. */
export function resetSeatLine(): void {
  change(NONE);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the place of the line on an office's page holds: the line, nothing once it has stood there, or null. */
export type SeatPlace = 'line' | 'empty' | null;

function placeOn(officeId: string): SeatPlace {
  if (line.asked === officeId) return 'line';
  return line.drawnOn === officeId ? 'empty' : null;
}

export function useSeatPlace(officeId: string): SeatPlace {
  return useSyncExternalStore(
    subscribe,
    () => placeOn(officeId),
    () => null,
  );
}
