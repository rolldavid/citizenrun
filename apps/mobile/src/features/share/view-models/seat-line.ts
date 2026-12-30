import { useSyncExternalStore } from 'react';

import { noteAsked } from '@/lib/one-question';
import { sharesOpen } from '@/lib/shares-open';

// The one line after a person follows an office, which offers a seat to be shared: once in a visit,
// and never about a person, a vote or money. The page of the office just followed asks for nothing: the
// line waits for the page of another one, and is spent only where a page draws it.

type Line = {
  /** The office followed last: its page asks for nothing. */
  followed: string | null;
  /** Whether a follow has asked for the line. */
  asked: boolean;
  /** The office whose page drew the line: the visit's one chance is spent there. */
  drawnOn: string | null;
};

const NONE: Line = { followed: null, asked: false, drawnOn: null };

let line = NONE;
const listeners = new Set<() => void>();

function change(next: Partial<Line>): void {
  line = { ...line, ...next };
  for (const listener of [...listeners]) listener();
}

/** Notes the follow, and asks for the line until it was drawn once in the visit. */
export function offerSeat(officeId: string): void {
  const asked = line.asked || (line.drawnOn === null && sharesOpen());
  change({ followed: officeId, asked });
}

/** Takes the line away: its office is no longer followed, or its page has gone. */
export function endSeatLine(): void {
  if (line.asked) change({ asked: false });
}

let leaving: ReturnType<typeof setTimeout> | null = null;

/** Follows the page that draws the line: it goes with the page, and stays where the page is only drawn anew. */
export function followSeatPage(officeId: string): () => void {
  if (leaving !== null) clearTimeout(leaving);
  leaving = null;
  change({ drawnOn: officeId });
  noteAsked();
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

/**
 * What the place of the line on an office's page holds: the line; `next`, where it may be drawn; nothing,
 * because the office was just followed or the line has stood; or null, where the app's own may stand.
 */
export type SeatPlace = 'line' | 'next' | 'empty' | null;

function placeOn(officeId: string): SeatPlace {
  if (line.asked && line.drawnOn === officeId) return 'line';
  if (line.followed === officeId || line.drawnOn !== null) return 'empty';
  return line.asked ? 'next' : null;
}

export function useSeatPlace(officeId: string): SeatPlace {
  return useSyncExternalStore(
    subscribe,
    () => placeOn(officeId),
    () => null,
  );
}
