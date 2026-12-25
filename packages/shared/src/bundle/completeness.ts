import type { z } from 'zod';
import type { ConfidenceSchema, ElectionKindSchema } from './common.ts';

// P8-57 as one pure rule (PIPE-loader-completeness): the loader labels each office
// with it, and the coverage report counts the labels with it. No clock and no I/O: the caller
// passes `today` in the jurisdiction's zone.

type Confidence = z.infer<typeof ConfidenceSchema>;
type ElectionKind = z.infer<typeof ElectionKindSchema>;

/** offices.completeness */
export type Completeness = 'complete' | 'partial' | 'minimal';

/** One act-on value of an office: whether it is known, and the confidence of its proof. */
export type ActOnValue = { readonly known: boolean; readonly confidence: Confidence | null };

export type OfficeCompletenessInput = {
  readonly placeholder: boolean;
  readonly filingFee: ActOnValue; // offices.filing_fee_cents
  readonly signatures: ActOnValue; // offices.signatures_required
  readonly whereToFile: ActOnValue; // offices.where_to_file
  readonly pay: ActOnValue; // offices.pay_annual_cents or pay_amount_cents
  readonly filingDeadline: ActOnValue; // filing_deadline of the office's next election
};

type Meta = { readonly confidence: Confidence } | null | undefined;

/** One pay figure of an office and the proof stored for it. */
export type PayFigure = { readonly value: number | null; readonly meta: Meta };

/** One filing track as L-headline-deadline reads it. */
export type HeadlineTrack = {
  readonly track: string;
  readonly closesOn: string | null;
  readonly closesTime: string | null;
  readonly confidence: Confidence;
  readonly closesOnConfidence: Confidence | null;
};

/** One election of an office, with the confidence of its headline track's closing date. */
export type ElectionDeadline = {
  readonly electionDate: string;
  readonly filingDeadline: string | null;
  readonly deadlineConfidence: Confidence | null;
  /** A runoff is never the next fileable election (02 T-offices, L-target-election rule 1). */
  readonly kind?: ElectionKind;
};

const RANK: Readonly<Record<Confidence, number>> = { low: 0, medium: 1, high: 2 };
const NOT_KNOWN: ActOnValue = { known: false, confidence: null };

function byteOrder(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** A known value with no proof counts as low (00 section 4.6); a real zero is known (00 section 4.5). */
export function actOnValue(value: unknown, meta: Meta): ActOnValue {
  if (value === null || value === undefined) {
    return NOT_KNOWN;
  }
  return { known: true, confidence: meta?.confidence ?? 'low' };
}

/** Pay is known when either figure is; its proof is the annual figure's when that is set, else the per-period amount's. */
export function payValue(annual: PayFigure, amount: PayFigure): ActOnValue {
  if (annual.value !== null) {
    return actOnValue(annual.value, annual.meta);
  }
  return actOnValue(amount.value, amount.meta);
}

/**
 * The election's headline deadline (L-headline-deadline, 03b section 4.1 step 6): the earliest
 * closing date, with the confidence of the headline track among those closing then (by time, a
 * null time last, then the track name in byte order).
 */
export function headlineDeadline(tracks: readonly HeadlineTrack[]): {
  date: string | null;
  confidence: Confidence | null;
} {
  let headline: HeadlineTrack | null = null;
  for (const track of tracks) {
    if (track.closesOn === null) {
      continue;
    }
    if (headline === null || compareHeadline(track, headline) < 0) {
      headline = track;
    }
  }
  if (headline === null) {
    return { date: null, confidence: null };
  }
  return {
    date: headline.closesOn,
    confidence: headline.closesOnConfidence ?? headline.confidence,
  };
}

function compareHeadline(a: HeadlineTrack, b: HeadlineTrack): number {
  return (
    byteOrder(a.closesOn ?? '', b.closesOn ?? '') ||
    compareNullsLast(a.closesTime, b.closesTime) ||
    byteOrder(a.track, b.track)
  );
}

function compareNullsLast(a: string | null, b: string | null): number {
  if (a === null || b === null) {
    return a === b ? 0 : a === null ? 1 : -1;
  }
  return byteOrder(a, b);
}

function isFileable(election: ElectionDeadline, today: string): boolean {
  if (election.kind === 'primary_runoff' || election.kind === 'general_runoff') {
    return false;
  }
  return election.filingDeadline !== null
    ? election.filingDeadline >= today
    : election.electionDate > today;
}

function compareNext(a: ElectionDeadline, b: ElectionDeadline): number {
  return (
    byteOrder(a.electionDate, b.electionDate) ||
    compareNullsLast(a.filingDeadline, b.filingDeadline) ||
    // Equal date and deadline: the lower confidence, so the label never depends on row order.
    rankOf(a.deadlineConfidence) - rankOf(b.deadlineConfidence)
  );
}

function rankOf(confidence: Confidence | null): number {
  return confidence === null ? -1 : RANK[confidence];
}

/**
 * The filing deadline of the office's next election: the earliest election whose deadline
 * is today or later, or whose deadline is unknown and whose date is after today. `today` is the
 * jurisdiction's calendar day (YYYY-MM-DD); dates compare as strings.
 */
export function nextElectionDeadline(
  elections: readonly ElectionDeadline[],
  today: string,
): ActOnValue {
  let next: ElectionDeadline | null = null;
  for (const election of elections) {
    if (isFileable(election, today) && (next === null || compareNext(election, next) < 0)) {
      next = election;
    }
  }
  if (next === null || next.filingDeadline === null) {
    return NOT_KNOWN;
  }
  return { known: true, confidence: next.deadlineConfidence ?? 'low' };
}

/** True when the office is not a placeholder and its seat count is established. */
export function isSeatCountKnown(office: {
  readonly placeholder: boolean;
  readonly seats_known?: boolean | null | undefined;
  readonly seat_count_known?: boolean | undefined;
}): boolean {
  return !office.placeholder && office.seats_known !== false && office.seat_count_known !== false;
}

/**
 * P8-57's thresholds: a placeholder is minimal; five known values whose lowest
 * confidence is medium or high are complete; five with a low one, or two to four, are partial;
 * zero or one is minimal. A known value with no confidence counts as low.
 */
export function officeCompleteness(input: OfficeCompletenessInput): Completeness {
  if (input.placeholder) {
    return 'minimal';
  }
  const values = [
    input.filingFee,
    input.signatures,
    input.whereToFile,
    input.pay,
    input.filingDeadline,
  ];
  const known = values.filter((value) => value.known);
  if (known.length === values.length) {
    const lowest = Math.min(...known.map((value) => rankOf(value.confidence ?? 'low')));
    return lowest >= RANK.medium ? 'complete' : 'partial';
  }
  return known.length >= 2 ? 'partial' : 'minimal';
}
