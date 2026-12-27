// The FEC cycle a run reads and the candidate page a row links to (PIPE-adapter-fec, "Cycle").
import { addDays, novemberElectionDay } from '@citizenrun/rules';
import { localDateTimeIn } from '@citizenrun/shared';
import type { ParseContext } from '../../types.ts';

/** The zone whose calendar date is the matcher's today: the last zone where a day ends. */
export const FEC_TODAY_ZONE = 'Pacific/Pago_Pago';

/** The candidate's page on the FEC's site (P8-24). */
export function fecCandidateUrl(candId: string): string {
  return `https://www.fec.gov/data/candidate/${candId}/`;
}

/**
 * The two-year cycle whose files are read: Y = year(today) when even, else year(today) + 1; Y + 2
 * once today is after the general election of Y. `today` is the Pacific/Pago_Pago calendar date of
 * the run's `now`, the matcher's today, never the UTC date (PIPE-adapter-fec, "Cycle").
 */
export function fecCycle(today: string): number {
  const year = Number(today.slice(0, 4));
  const even = year % 2 === 0 ? year : year + 1;
  return today > novemberElectionDay(even) ? even + 2 : even;
}

/** The day after the previous cycle's general election (e.g. 2026-11-04 for the 2028 cycle). */
export function cycleStartDate(cycle: number): string {
  return addDays(novemberElectionDay(cycle - 2), 1);
}

/** The cycle of a run's `now`. */
export function runCycle(now: Date): number {
  return fecCycle(localDateTimeIn(FEC_TODAY_ZONE, now).date);
}

/**
 * The cycle `parse` reads its rows into, from its context only: in a live run (`today` is the UTC
 * date of `checkedAt`) the Pago Pago date of `checkedAt`, as `fetch` computes it; in a replay, whose
 * `today` is the replayed day, `today`.
 */
export function parseCycle(parse: ParseContext): number {
  if (parse.today === parse.checkedAt.slice(0, 10)) {
    return runCycle(new Date(parse.checkedAt));
  }
  return fecCycle(parse.today);
}
