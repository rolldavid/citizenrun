// L-money-window: the two-year periods, a person's window, the default period and the topic window.
// Dates are calendar strings; no Date object is built, so the machine's zone never matters.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The even year of the two-year FEC period containing a date ('2027-03-05' gives 2028). */
export function cycleOf(date: string): number {
  const year = DATE.exec(date)?.[1];
  if (year === undefined) {
    throw new RangeError('not a calendar date');
  }
  const y = Number(year);
  return y % 2 === 0 ? y : y + 1;
}

/** '2025-26' for 2026. */
export function cycleLabel(cycle: number): string {
  return `${String(cycle - 1)}-${String(cycle % 100).padStart(2, '0')}`;
}

/** The periods of a person's window, ascending. */
export function windowOf(i: {
  seat: 'house' | 'senate' | 'challenger';
  currentCycle: number;
  seatLastElectedCycle: number | null;
  upInCurrent: boolean;
  ownCommitteeCycles: readonly number[];
}): number[] {
  if (i.seat === 'challenger') {
    return [...new Set(i.ownCommitteeCycles.filter((c) => c <= i.currentCycle))].sort(
      (a, b) => a - b,
    );
  }
  const from = i.seatLastElectedCycle;
  if (i.seat === 'house' || i.upInCurrent || from === null || from > i.currentCycle) {
    return [i.currentCycle];
  }
  const cycles: number[] = [];
  for (let c = from; c <= i.currentCycle; c += 2) {
    cycles.push(c);
  }
  return cycles;
}

/** The default period (the newest the campaign has reported on) and a newer period shown as "so far". */
export function defaultPeriod(
  periods: ReadonlyArray<{ cycle: number; campaignReported: boolean }>,
): {
  defaultCycle: number | null;
  soFarCycle: number | null;
} {
  let defaultCycle: number | null = null;
  for (const p of periods) {
    if (p.campaignReported && (defaultCycle === null || p.cycle > defaultCycle)) {
      defaultCycle = p.cycle;
    }
  }
  let soFarCycle: number | null = null;
  for (const p of periods) {
    if (p.campaignReported || (defaultCycle !== null && p.cycle <= defaultCycle)) {
      continue;
    }
    if (soFarCycle === null || p.cycle > soFarCycle) {
      soFarCycle = p.cycle;
    }
  }
  return { defaultCycle, soFarCycle };
}

/**
 * The window a topic line reads. It moves on to its newest period only when no listed committee is
 * `not_yet_due` for it; until then it ends at the last completed period.
 */
export function topicWindow(
  window: readonly number[],
  newestCycleHasNotYetDueListed: boolean,
): number[] {
  if (!newestCycleHasNotYetDueListed || window.length === 0) {
    return [...window];
  }
  const lastCompleted = Math.max(...window) - 2;
  const kept = window.filter((c) => c <= lastCompleted);
  return kept.length > 0 ? kept : [lastCompleted];
}
