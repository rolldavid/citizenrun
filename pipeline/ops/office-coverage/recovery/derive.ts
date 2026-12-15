// The dated election sequence of each seat, read from a capture's editions side by side. A seat's
// years are the regular, full-term elections it is listed in since the newest boundary change; the
// spacing comes from two or more of those years, or from the cited term when only one edition
// lists the seat. Nothing is guessed: a seat no edition settles stays out, with its reason.
// Old editions (before the boundary change) are traced and never decide; a short-term or special
// contest is a vacancy and never moves the regular cycle.
import { kebab } from '@citizenrun/shared';
import { localCycleKey } from '../../../stages/expand/local-cycles.ts';
import type { LocalCycleRow } from '../../../stages/expand/local-cycles.ts';
import type { Capture, CapturedSeat, Edition } from './capture.ts';

export class CaptureError extends Error {
  override readonly name = 'CaptureError';
}

export type EditionUse = 'current' | 'old_vintage' | 'duplicate';

export type EditionTrace = {
  readonly election_date: string;
  readonly source_url: string;
  readonly kind: Edition['kind'];
  readonly complete: boolean;
  readonly use: EditionUse;
};

export type SeatStatus =
  /** Two or more current editions agree: the cycle is grounded independently. */
  | 'settled'
  /** One current edition and the cited term: usable, from a single edition. */
  | 'single_edition'
  /** Listed only in a short-term or special contest. */
  | 'vacancy_only'
  /** No current edition settles the seat. */
  | 'unsettled'
  /** The current editions contradict each other or the cited term. */
  | 'conflict';

export type SeatTrace = {
  readonly seat: string | null;
  readonly key: string;
  readonly status: SeatStatus;
  readonly reason: string | null;
  /** Years of the current editions that list the seat for a full term. */
  readonly years: readonly number[];
  /** Years of the editions before the boundary change that list the seat for a full term. */
  readonly old_years: readonly number[];
  /** Whether the old years fall on the current cycle; null without old years or a cycle. */
  readonly old_agrees: boolean | null;
  /** Dates of the short-term or special contests for the seat. */
  readonly vacancies: readonly string[];
  /** Years of complete regular current editions that leave the seat out. */
  readonly absent_years: readonly number[];
  readonly row: LocalCycleRow | null;
};

export type CaptureTrace = {
  readonly state: string;
  readonly unit_key: string;
  readonly office_type_id: string;
  /** The effective date of the newest boundary change on or before the as-of date. */
  readonly vintage_from: string | null;
  readonly editions: readonly EditionTrace[];
  readonly seats: readonly SeatTrace[];
  readonly rows: readonly LocalCycleRow[];
};

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Compares labels so that `District 2` sorts before `District 10`; null (at large) first. */
export function compareLabels(a: string | null, b: string | null): number {
  if (a === null || b === null) {
    return a === b ? 0 : a === null ? -1 : 1;
  }
  const split = (s: string) => kebab(s).split(/(\d+)/);
  const left = split(a);
  const right = split(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] ?? '';
    const y = right[i] ?? '';
    if (x === y) {
      continue;
    }
    const isNumber = /^\d+$/.test(x) && /^\d+$/.test(y);
    if (isNumber) {
      return Number(x) - Number(y);
    }
    return x < y ? -1 : 1;
  }
  return 0;
}

function editionKey(edition: Edition): string {
  return `${edition.election_date}|${edition.source_url}`;
}

function seatsKey(seats: readonly CapturedSeat[]): string {
  return JSON.stringify(
    [...seats]
      .map((seat) => [seat.label === null ? '' : kebab(seat.label), seat.term, seat.quote])
      .sort(),
  );
}

function seatKeyOfLabel(capture: Capture, label: string | null): string {
  return localCycleKey({
    unit_key: capture.unit_key,
    office_type_id: capture.office_type_id,
    seat_label: label,
  });
}

/** The editions in date order with duplicates marked; two captures of one edition must agree. */
function traceEditions(
  capture: Capture,
  vintageFrom: string | null,
): { readonly traces: EditionTrace[]; readonly used: Edition[] } {
  const seen = new Map<string, string>();
  const ordered = [...capture.editions].sort((a, b) =>
    a.election_date === b.election_date
      ? a.source_url < b.source_url
        ? -1
        : a.source_url > b.source_url
          ? 1
          : 0
      : a.election_date < b.election_date
        ? -1
        : 1,
  );
  const traces: EditionTrace[] = [];
  const used: Edition[] = [];
  for (const edition of ordered) {
    const key = editionKey(edition);
    const seats = seatsKey(edition.seats);
    const before = seen.get(key);
    let use: EditionUse;
    if (before !== undefined) {
      if (before !== seats) {
        throw new CaptureError(
          `two captures of the edition of ${edition.election_date} list different seats`,
        );
      }
      use = 'duplicate';
    } else {
      seen.set(key, seats);
      use = vintageFrom !== null && edition.election_date < vintageFrom ? 'old_vintage' : 'current';
      used.push(edition);
    }
    traces.push({
      election_date: edition.election_date,
      source_url: edition.source_url,
      kind: edition.kind,
      complete: edition.complete,
      use,
    });
  }
  return { traces, used };
}

function listsFull(edition: Edition, key: string, capture: Capture): CapturedSeat | undefined {
  return edition.seats.find(
    (seat) => seat.term === 'full' && seatKeyOfLabel(capture, seat.label) === key,
  );
}

type Cycle = { readonly first: number; readonly every: number };

function onCycle(year: number, cycle: Cycle): boolean {
  return (((year - cycle.first) % cycle.every) + cycle.every) % cycle.every === 0;
}

/** The spacing of `years` (two or more), checked against the cited term; a reason when none. */
function spacing(
  years: readonly number[],
  term: number | null,
): { readonly every: number } | { readonly reason: string } {
  let step = 0;
  for (let i = 1; i < years.length; i += 1) {
    step = gcd(step, (years[i] ?? 0) - (years[i - 1] ?? 0));
  }
  if (term !== null) {
    return step % term === 0 ? { every: term } : { reason: 'spacing_disagrees_with_term' };
  }
  return step >= 1 && step <= 15 ? { every: step } : { reason: 'spacing_out_of_range' };
}

function traceSeat(
  capture: Capture,
  label: string | null,
  key: string,
  editions: readonly Edition[],
  vintageFrom: string | null,
): SeatTrace {
  const isCurrent = (edition: Edition) =>
    vintageFrom === null || edition.election_date >= vintageFrom;
  const regular = editions.filter((edition) => edition.kind === 'regular');
  const years = [
    ...new Set(
      regular
        .filter((edition) => isCurrent(edition) && listsFull(edition, key, capture) !== undefined)
        .map((edition) => yearOf(edition.election_date)),
    ),
  ].sort((a, b) => a - b);
  const oldYears = [
    ...new Set(
      regular
        .filter((edition) => !isCurrent(edition) && listsFull(edition, key, capture) !== undefined)
        .map((edition) => yearOf(edition.election_date)),
    ),
  ].sort((a, b) => a - b);
  const vacancies = [
    ...new Set(
      editions
        .filter((edition) =>
          edition.seats.some(
            (seat) =>
              seatKeyOfLabel(capture, seat.label) === key &&
              (seat.term === 'short' || edition.kind === 'special'),
          ),
        )
        .map((edition) => edition.election_date),
    ),
  ].sort();
  const absentYears = [
    ...new Set(
      regular
        .filter(
          (edition) =>
            isCurrent(edition) &&
            edition.complete &&
            listsFull(edition, key, capture) === undefined,
        )
        .map((edition) => yearOf(edition.election_date)),
    ),
  ]
    .filter((year) => !years.includes(year))
    .sort((a, b) => a - b);
  const base = {
    seat: label,
    key,
    years,
    old_years: oldYears,
    vacancies,
    absent_years: absentYears,
  };
  if (years.length === 0) {
    return {
      ...base,
      status: vacancies.length > 0 && oldYears.length === 0 ? 'vacancy_only' : 'unsettled',
      reason: oldYears.length > 0 ? 'only_before_boundary_change' : 'no_regular_listing',
      old_agrees: null,
      row: null,
    };
  }
  const term = capture.term_years?.value ?? null;
  let every: number;
  if (years.length === 1) {
    if (term === null) {
      return {
        ...base,
        status: 'unsettled',
        reason: 'one_edition_no_cited_term',
        old_agrees: null,
        row: null,
      };
    }
    every = term;
  } else {
    const spaced = spacing(years, term);
    if ('reason' in spaced) {
      return { ...base, status: 'conflict', reason: spaced.reason, old_agrees: null, row: null };
    }
    every = spaced.every;
  }
  const first = years[years.length - 1] ?? 0;
  const cycle = { first, every };
  const offYear = absentYears.find((year) => onCycle(year, cycle));
  if (offYear !== undefined) {
    return {
      ...base,
      status: 'conflict',
      reason: 'left_out_in_a_cycle_year',
      old_agrees: null,
      row: null,
    };
  }
  const oldAgrees = oldYears.length === 0 ? null : oldYears.every((year) => onCycle(year, cycle));
  // The newest current edition that lists the seat for a full term is the row's citation; of two
  // pages for one election, the complete list.
  const cited = regular
    .filter(
      (edition) =>
        isCurrent(edition) &&
        yearOf(edition.election_date) === first &&
        listsFull(edition, key, capture) !== undefined,
    )
    .sort((a, b) => Number(b.complete) - Number(a.complete))[0];
  const seat = cited === undefined ? undefined : listsFull(cited, key, capture);
  if (cited === undefined || seat === undefined) {
    throw new CaptureError('a listed year has no edition');
  }
  return {
    ...base,
    status: years.length >= 2 ? 'settled' : 'single_edition',
    reason: null,
    old_agrees: oldAgrees,
    row: {
      state: capture.state,
      unit_key: capture.unit_key,
      office_type_id: capture.office_type_id,
      seat_label: label,
      first,
      every,
      source_url: cited.source_url,
      quote: seat.quote,
      read_on: cited.read_on,
    },
  };
}

/**
 * The trace of a capture as of `asOf` (YYYY-MM-DD): every edition's use, every seat's years and
 * status, and the cited cycle rows of the seats that are settled or listed once with a cited
 * term. Throws CaptureError when two captures of one edition disagree.
 */
export function traceCapture(capture: Capture, asOf: string): CaptureTrace {
  const changes = capture.boundary_changes
    .map((change) => change.effective)
    .filter((date) => date <= asOf)
    .sort();
  const vintageFrom = changes[changes.length - 1] ?? null;
  const { traces, used } = traceEditions(capture, vintageFrom);
  const labels = new Map<string, string | null>();
  for (const edition of used) {
    for (const seat of edition.seats) {
      const key = seatKeyOfLabel(capture, seat.label);
      if (!labels.has(key)) {
        labels.set(key, seat.label);
      }
    }
  }
  const seats = [...labels.entries()]
    .sort(([, a], [, b]) => compareLabels(a, b))
    .map(([key, label]) => traceSeat(capture, label, key, used, vintageFrom));
  return {
    state: capture.state,
    unit_key: capture.unit_key,
    office_type_id: capture.office_type_id,
    vintage_from: vintageFrom,
    editions: traces,
    seats,
    rows: seats.flatMap((seat) => (seat.row === null ? [] : [seat.row])),
  };
}
