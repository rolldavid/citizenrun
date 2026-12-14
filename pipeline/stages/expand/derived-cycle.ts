// The election cycle a certified regular general result gives an office (PIPE-expand before step 8,
// D-923 as amended by D-942 O-A). Pure: stage 4 reads stage 7's newest results and sets each office
// reference's `derived_cycle` from it before its elections are made.
import { novemberElectionDay } from '@citizenrun/rules';
import type { BResult } from '@citizenrun/shared';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';

/** The longest quote a citation holds (DerivedCycleRowSchema). */
const QUOTE_MAX = 2000;
/** The longest spacing a cycle holds: the longest term an office reference holds. */
const EVERY_MAX = 15;

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** A certified regular general: kind `general` (not special, not a runoff) with no party. */
function isRegularGeneral(result: BResult): boolean {
  return result.certified && result.kind === 'general' && result.party === null;
}

/** A certified retention question (O-E): kind `retention` with no party, retained or not. */
function isRetention(result: BResult): boolean {
  return result.certified && result.kind === 'retention' && result.party === null;
}

/** Newest first, ties by source key. */
function newestFirst(results: readonly BResult[]): BResult[] {
  return [...results].sort((a, b) =>
    a.election_date !== b.election_date
      ? a.election_date < b.election_date
        ? 1
        : -1
      : byteOrder(a.source_key, b.source_key),
  );
}

/** The office's certified regular generals, newest first (ties by source key). */
function regularGenerals(results: readonly BResult[]): BResult[] {
  return newestFirst(results.filter(isRegularGeneral));
}

/**
 * Each winner's name and votes as the result row writes them, `<name> <votes>`, joined by `; `,
 * as many as the quote holds; null when the row names no winner.
 */
function winnersQuote(result: BResult): string | null {
  const parts: string[] = [];
  let length = 0;
  for (const candidate of result.candidates ?? []) {
    if (!candidate.winner) {
      continue;
    }
    const part = `${candidate.name} ${String(candidate.votes)}`;
    const added = parts.length === 0 ? part.length : part.length + 2;
    if (length + added > QUOTE_MAX) {
      break;
    }
    parts.push(part);
    length += added;
  }
  return parts.length === 0 ? null : parts.join('; ');
}

/** A retained judge's question as the result row writes it, `retained: yes <votes>; no <votes>`. */
function retainedQuote(result: BResult): string | null {
  if (result.retained !== true) {
    return null;
  }
  return result.yes_votes === null || result.no_votes === null
    ? 'retained'
    : `retained: yes ${String(result.yes_votes)}; no ${String(result.no_votes)}`;
}

/**
 * The cycle row anchored on `result`; null when the result has no source URL, or a general names no
 * winner, or a retention question did not retain its judge.
 */
function cycleRow(result: BResult, first: number, every: number): DerivedCycleRow | null {
  const quote = result.kind === 'retention' ? retainedQuote(result) : winnersQuote(result);
  if (result.source_url === null || quote === null) {
    return null;
  }
  return {
    first,
    every,
    citation: {
      citation: `Certified results, ${result.election_date} ${result.kind}`,
      sourceUrl: result.source_url,
      quote,
      validFrom: result.election_date,
      validTo: null,
    },
    result_key: result.source_key,
    checked_at: result.checked_at,
  };
}

/**
 * D-923's rule for an office with no schedule, over one office's results: its two newest certified
 * regular generals were each on their year's November election day; the newer one's year is
 * `first` and the spacing of their years is `every`. Otherwise null.
 */
export function novemberCycle(
  results: readonly BResult[],
): { readonly first: number; readonly every: number } | null {
  const [newest, previous] = regularGenerals(results);
  if (newest === undefined || previous === undefined) {
    return null;
  }
  const first = yearOf(newest.election_date);
  const before = yearOf(previous.election_date);
  if (
    newest.election_date !== novemberElectionDay(first) ||
    previous.election_date !== novemberElectionDay(before)
  ) {
    return null;
  }
  const every = first - before;
  return every >= 1 && every <= EVERY_MAX ? { first, every } : null;
}

/**
 * The derived cycle of each office reference, by slug (D-923, D-942 O-A). A reference with a
 * schedule and a `term_years` that is a whole number is elected every `term_years` from the year
 * of its newest certified regular general or certified retention question: a judge retained for a
 * term stands again when it ends, and a question that did not retain its judge anchors nothing (the
 * next judge's year follows an appointment). A reference with no schedule takes `novemberCycle` of
 * its results, kept only when its spacing equals `term_years` or `term_years` is unknown. A
 * reference with neither, or whose anchoring result has no source URL or names no winner, has
 * none.
 */
export function derivedCycles(input: {
  readonly refs: readonly OfficeRefRow[];
  readonly results: readonly BResult[];
}): ReadonlyMap<string, DerivedCycleRow> {
  const byOffice = new Map<string, BResult[]>();
  for (const result of input.results) {
    if (!isRegularGeneral(result) && !isRetention(result)) {
      continue;
    }
    const list = byOffice.get(result.office_key) ?? [];
    list.push(result);
    byOffice.set(result.office_key, list);
  }
  const cycles = new Map<string, DerivedCycleRow>();
  for (const ref of input.refs) {
    const results = byOffice.get(ref.slug);
    if (results === undefined) {
      continue;
    }
    let row: DerivedCycleRow | null = null;
    if (ref.schedule === null) {
      const newest = regularGenerals(results)[0];
      const cycle = novemberCycle(results);
      if (
        newest !== undefined &&
        cycle !== null &&
        (ref.term_years === null || ref.term_years === cycle.every)
      ) {
        row = cycleRow(newest, cycle.first, cycle.every);
      }
      if (row !== null) {
        cycles.set(ref.slug, row);
      }
      continue;
    }
    const newest = newestFirst(results)[0];
    if (newest === undefined) {
      continue;
    }
    if (
      ref.term_years !== null &&
      Number.isInteger(ref.term_years) &&
      ref.term_years >= 1 &&
      ref.term_years <= EVERY_MAX
    ) {
      row = cycleRow(newest, yearOf(newest.election_date), ref.term_years);
    }
    if (row !== null) {
      cycles.set(ref.slug, row);
    }
  }
  return cycles;
}
