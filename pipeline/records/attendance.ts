// PIPE-records-attendance (D-942 O-N): each member's roll calls held, recorded, present, missed
// and excused per Congress or session, and over the current term, from every roll call the
// scope's ingest output holds (not only the labelled ones). Pure: no clock, no I/O.
import { BMemberAttendanceSchema, type BMemberAttendance } from '@citizenrun/shared';
import { attendanceKey, sessionPeriodKey, type MemberVoteOption } from '@citizenrun/shared/record';
import { appendAll } from '../lib/arrays.ts';
import { byteOrder, maxDate, minDate } from './claims.ts';

export type AttendancePeriodLabel =
  | { readonly kind: 'congress'; readonly congress: number }
  | { readonly kind: 'session'; readonly session: string };

export type AttendanceTerm = {
  readonly since: string | null;
  readonly termEnd: string | null;
  readonly termYears: number | null;
};

export type AttendanceInput = {
  readonly bodyKey: string;
  /** The dataset file the votes came from (a Voteview votes file, or the dump of the month read). */
  readonly sourceUrl: string;
  /** The body's as-of date (latest roll call loaded). */
  readonly asOf: string;
  readonly windowFrom: string;
  /** Every ingested roll call of the body; memberLevel false for a tally-only roll call (D-728). */
  readonly rollCalls: ReadonlyArray<{
    readonly key: string;
    readonly date: string;
    readonly period: AttendancePeriodLabel;
    readonly memberLevel: boolean;
  }>;
  /** Roll call key -> person key -> option: the linked rows of the ingest output. */
  readonly votes: ReadonlyMap<string, ReadonlyMap<string, MemberVoteOption>>;
  /** From buildBodyMembers' service windows; lastDay null for a current member. */
  readonly members: ReadonlyArray<{
    readonly personKey: string;
    readonly firstDay: string;
    readonly lastDay: string | null;
  }>;
  /** Person key -> the officeholder's term: current holders only. */
  readonly terms: ReadonlyMap<string, AttendanceTerm>;
  /** Whether the source used the option `excused` in that period, called with the period key (`c<congress>` or `s<session>`). */
  readonly excusedRecorded: (period: string) => boolean;
};

export type AttendanceResult = {
  readonly rows: BMemberAttendance[];
  /** Rows with the option `excused` in a period whose source does not record it, counted as missed. */
  readonly strayExcused: number;
};

/** R1: a recorded vote cast. */
const PRESENT: ReadonlySet<MemberVoteOption> = new Set(['yes', 'no', 'present', 'abstain']);

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The period key of L-record-keys: `c<congress>` or `s<session id>`. */
export function periodKeyOf(period: AttendancePeriodLabel): string {
  return period.kind === 'congress'
    ? `c${String(period.congress)}`
    : sessionPeriodKey(period.session);
}

/** The periods in which a linked row carries the option `excused`, for `excusedRecorded`. */
export function excusedPeriods(
  rollCalls: AttendanceInput['rollCalls'],
  votes: AttendanceInput['votes'],
): (period: string) => boolean {
  const used = new Set<string>();
  for (const rollCall of rollCalls) {
    const rows = votes.get(rollCall.key);
    if (rows === undefined) {
      continue;
    }
    for (const option of rows.values()) {
      if (option === 'excused') {
        used.add(periodKeyOf(rollCall.period));
        break;
      }
    }
  }
  return (period) => used.has(period);
}

/** `date` moved back by whole years, same month and day; 29 February becomes the 28th in a common year. */
function minusYears(date: string, years: number): string {
  const match = ISO_DATE.exec(date);
  if (match === null) {
    throw new RangeError('a term end is a YYYY-MM-DD date');
  }
  const [, y = '', m = '', d = ''] = match;
  const year = Number(y) - years;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const day = m === '02' && d === '29' && !leap ? '28' : d;
  return `${String(year).padStart(4, '0')}-${m}-${day}`;
}

/**
 * R2: the current term's window, from the later of `since`, `termEnd` minus `termYears`, the
 * body's window and the member's first day, to the earlier of the member's last day and the
 * as-of date. Null when the term end or length is unknown, `since` is after the term end, or the
 * window is empty.
 */
export function termWindow(
  t: AttendanceTerm,
  windowFrom: string,
  firstDay: string,
  lastDay: string,
  asOf: string,
): { from: string; to: string } | null {
  if (t.termEnd === null || t.termYears === null) {
    return null;
  }
  if (!Number.isInteger(t.termYears) || t.termYears < 1) {
    return null;
  }
  if (t.since !== null && t.since > t.termEnd) {
    return null;
  }
  const starts = [minusYears(t.termEnd, t.termYears), windowFrom, firstDay];
  if (t.since !== null) {
    starts.push(t.since);
  }
  const from = starts.reduce(maxDate);
  const to = minDate(lastDay, asOf);
  return from <= to ? { from, to } : null;
}

type RollCall = AttendanceInput['rollCalls'][number] & { readonly periodKey: string };

type Counts = {
  held: number;
  recorded: number;
  present: number;
  missed: number;
  excused: number | null;
  stray: number;
};

function count(
  held: readonly RollCall[],
  personKey: string,
  votes: AttendanceInput['votes'],
  recordsExcused: (periodKey: string) => boolean,
): Counts {
  const c: Counts = {
    held: held.length,
    recorded: 0,
    present: 0,
    missed: 0,
    excused: null,
    stray: 0,
  };
  for (const rollCall of held) {
    const excusedHere = recordsExcused(rollCall.periodKey);
    if (excusedHere && c.excused === null) {
      c.excused = 0;
    }
    const option = votes.get(rollCall.key)?.get(personKey);
    if (option === undefined) {
      continue; // R1: neither present nor missed; lowers recorded
    }
    c.recorded += 1;
    if (PRESENT.has(option)) {
      c.present += 1;
    } else if (option === 'excused' && excusedHere) {
      c.excused = (c.excused ?? 0) + 1;
    } else {
      c.missed += 1;
      if (option === 'excused') {
        c.stray += 1;
      }
    }
  }
  return c;
}

function row(
  i: AttendanceInput,
  personKey: string,
  periodKey: string,
  periodKind: BMemberAttendance['period_kind'],
  from: string,
  to: string,
  c: Counts,
): BMemberAttendance {
  const parsed = BMemberAttendanceSchema.safeParse({
    source_key: attendanceKey(i.bodyKey, personKey, periodKey),
    body_key: i.bodyKey,
    person_key: personKey,
    period_key: periodKey,
    period_kind: periodKind,
    period_from: from,
    period_to: to,
    roll_calls_held: c.held,
    recorded: c.recorded,
    present: c.present,
    missed: c.missed,
    excused: c.excused,
    complete: c.recorded * 20 >= c.held * 19, // the 95% rule of T-record_body_members
    source_url: i.sourceUrl,
    as_of: i.asOf,
  });
  if (!parsed.success) {
    throw new RangeError(
      `attendance produced an invalid row: ${parsed.error.issues.map((issue) => issue.message).join(', ')}`,
    );
  }
  return parsed.data;
}

/** Every member's attendance rows and the count of stray `excused` options (PIPE-records-attendance). */
export function computeAttendanceReport(i: AttendanceInput): AttendanceResult {
  const rollCalls: RollCall[] = i.rollCalls.map((rollCall) => ({
    ...rollCall,
    periodKey: periodKeyOf(rollCall.period),
  }));
  const periods = new Map<
    string,
    { kind: 'congress' | 'session'; start: string; end: string; rollCalls: RollCall[] }
  >();
  for (const rollCall of rollCalls) {
    const period = periods.get(rollCall.periodKey);
    if (period === undefined) {
      periods.set(rollCall.periodKey, {
        kind: rollCall.period.kind,
        start: rollCall.date,
        end: rollCall.date,
        rollCalls: [rollCall],
      });
    } else {
      period.start = minDate(period.start, rollCall.date);
      period.end = maxDate(period.end, rollCall.date);
      period.rollCalls.push(rollCall);
    }
  }
  const memo = new Map<string, boolean>();
  const recordsExcused = (periodKey: string): boolean => {
    let known = memo.get(periodKey);
    if (known === undefined) {
      known = i.excusedRecorded(periodKey);
      memo.set(periodKey, known);
    }
    return known;
  };
  const heldIn = (pool: readonly RollCall[], from: string, to: string): RollCall[] =>
    pool.filter((rollCall) => rollCall.memberLevel && rollCall.date >= from && rollCall.date <= to);

  const rows: BMemberAttendance[] = [];
  let strayExcused = 0;
  const members = [...i.members].sort((a, b) => byteOrder(a.personKey, b.personKey));
  for (const member of members) {
    const lastDay = member.lastDay ?? i.asOf;
    const term = i.terms.get(member.personKey);
    if (term !== undefined) {
      const window = termWindow(term, i.windowFrom, member.firstDay, lastDay, i.asOf);
      if (window !== null) {
        const held = heldIn(rollCalls, window.from, window.to);
        if (held.length > 0) {
          const c = count(held, member.personKey, i.votes, recordsExcused);
          rows.push(row(i, member.personKey, 'term', 'term', window.from, window.to, c));
        }
      }
    }
    const periodRows: BMemberAttendance[] = [];
    for (const [periodKey, period] of periods) {
      const from = [member.firstDay, period.start, i.windowFrom].reduce(maxDate);
      const to = minDate(lastDay, period.end);
      if (from > to) {
        continue;
      }
      const held = heldIn(period.rollCalls, from, to);
      if (held.length === 0) {
        continue;
      }
      const c = count(held, member.personKey, i.votes, recordsExcused);
      strayExcused += c.stray;
      periodRows.push(row(i, member.personKey, periodKey, period.kind, from, to, c));
    }
    periodRows.sort((a, b) =>
      a.period_from === b.period_from
        ? byteOrder(a.period_key, b.period_key)
        : a.period_from < b.period_from
          ? 1
          : -1,
    );
    appendAll(rows, periodRows);
  }
  return { rows, strayExcused };
}

/** Every member's attendance rows: by person key, the term row first, then periods newest first. */
export function computeAttendance(i: AttendanceInput): BMemberAttendance[] {
  return computeAttendanceReport(i).rows;
}
