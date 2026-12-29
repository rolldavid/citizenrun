import type { ElectionView } from '../schemas/civic.ts';

/** The parts of a filing window that sources of an election give different values for. */
export type DisputedWindow = { opens: boolean; closes: boolean; hour: boolean };

/**
 * Which parts of the window are disputed. Such a date or hour is never said as certain, and none of
 * the two is picked: it is left out (D-1175). A conflict about a field this build does not know is
 * taken as one about the closing day.
 */
export function disputedWindow(conflict: ElectionView['deadlineConflict']): DisputedWindow {
  const found: DisputedWindow = { opens: false, closes: false, hour: false };
  for (const { field, computed, scraped } of conflict ?? []) {
    if (computed.value === null || scraped.value === null || computed.value === scraped.value) {
      continue;
    }
    if (field === 'opens_on') found.opens = true;
    else if (field === 'closes_time') found.hour = true;
    else found.closes = true;
  }
  return found;
}
