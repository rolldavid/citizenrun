import type { SuspendedViewModel } from './suspended.types';

// Local, not the shared fixture helpers: the root fixtures, which the root layout's barrel loads, use these.
const noop = (): void => {};

/** An instant `dayOffset` days from today (negative: before) at `hhmm` UTC, made when the module loads. */
function fixtureInstant(dayOffset: number, hhmm: string): string {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + dayOffset);
  day.setUTCHours(hours, minutes, 0, 0);
  return day.toISOString();
}

const SINCE = fixtureInstant(-3, '14:10');

export const suspendedContentPolicy = {
  reason: 'content_policy',
  since: SINCE,
  onAppeal: noop,
  onContinue: noop,
} satisfies SuspendedViewModel;

export const suspendedSpam = {
  ...suspendedContentPolicy,
  reason: 'spam',
} satisfies SuspendedViewModel;

export const suspendedImpersonation = {
  ...suspendedContentPolicy,
  reason: 'impersonation',
} satisfies SuspendedViewModel;

export const suspendedCopyright = {
  ...suspendedContentPolicy,
  reason: 'copyright',
} satisfies SuspendedViewModel;

export const suspendedUnder18 = {
  ...suspendedContentPolicy,
  reason: 'under_18',
} satisfies SuspendedViewModel;

export const suspendedLegal = {
  ...suspendedContentPolicy,
  reason: 'legal',
} satisfies SuspendedViewModel;

export const suspendedOther = {
  ...suspendedContentPolicy,
  reason: 'other',
} satisfies SuspendedViewModel;

export const suspendedNoAppeal = {
  ...suspendedContentPolicy,
  onAppeal: null,
} satisfies SuspendedViewModel;
