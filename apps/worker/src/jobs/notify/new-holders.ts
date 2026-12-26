import { asSuffix } from '@citizenrun/db';
import {
  localDateTimeIn,
  middleConflict,
  nameKey,
  nicknameHit,
  parseName,
  suffixConflict,
} from '@citizenrun/shared';
import type { NicknamePairs } from '@citizenrun/shared';

// Who is new in an office (J-notify.event, `office_news`), decided from the holders' rows as they
// stood before a load and as they stand now. The first day on file is often the first day of the
// present term, so a person who was missed until now, or dropped and brought back, looks like
// someone new. A person is new only when the seat is known to have changed hands; in every other
// case nothing is told.

/** Older news is not told: the day of the election, or the holder's first day (days). */
export const NEWS_MAX_AGE_DAYS = 60;

/** The survivor of a merged person is at most this many steps away (PersonSummary). */
export const MAX_MERGE_HOPS = 5;

/** How long before a first day the election that filled the seat can have been (days). */
const ELECTED_WITHIN_DAYS = 366;

/** A runoff belongs to the election before it when it is at most this many days later. */
const RUNOFF_WITHIN_DAYS = 120;

const DAY_MS = 86_400_000;

/** A holder's row, live or as it stood before a load. */
export type HolderRow = {
  id: string;
  office_id: string;
  person_id: string;
  seat_label: string | null;
  since: string | null;
  until: string | null;
  term_end: string | null;
  term_ended_on: string | null;
  field_meta: unknown;
};

export type HolderChange = {
  row_id: string;
  op: string;
  before: Partial<HolderRow> | null;
};

export type PersonRow = {
  id: string;
  merged_into: string | null;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
  /** The person has a page: not retired, not on a roster only, not taken down. */
  shown: boolean;
};

/** The rows of an office before one load. */
export type Baseline = {
  rows: readonly HolderRow[];
  /** The office's day when the edition before that load was loaded: a later first day had not come. */
  knownThrough: string;
  /** The seats a source called vacant then. */
  vacant: number | null;
};

/** One day on which the office was voted on, a primary aside. */
export type Contest = {
  heldOn: string;
  /** Null when no result of the day is certified. */
  winners: readonly string[] | null;
};

export type NewHolderInput = {
  today: string;
  timezone: string;
  /** Null when no source states how many seats the office has. */
  seats: number | null;
  live: readonly HolderRow[];
  /** Before the load the news is of. */
  previous: Baseline;
  /**
   * Before the load that brought a row with its first day, for a row that was on file already and is
   * told only now; null when that load was the first one or its record is gone.
   */
  arrival: (rowId: string) => Baseline | null;
  /** Rows of the office an earlier load took away. */
  dropped: readonly HolderRow[];
  contests: readonly Contest[];
  people: ReadonlyMap<string, PersonRow>;
  pairs: NicknamePairs;
};

function entryOf(meta: unknown, key: string): Record<string, unknown> | null {
  if (typeof meta !== 'object' || meta === null) {
    return null;
  }
  const entry = (meta as Record<string, unknown>)[key];
  return typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : null;
}

function disputed(entry: Record<string, unknown> | null): boolean {
  return Array.isArray(entry?.['conflict']) && entry['conflict'].length > 0;
}

/** When a page last stated the value of `key`; null when it is worked out, unsure, disputed or unsourced. */
function statedAt(meta: unknown, key: string): Date | null {
  const entry = entryOf(meta, key);
  const checkedAt =
    typeof entry?.['checked_at'] === 'string' ? new Date(entry['checked_at']) : null;
  if (
    entry === null ||
    checkedAt === null ||
    Number.isNaN(checkedAt.getTime()) ||
    typeof entry['source_url'] !== 'string' ||
    entry['confidence'] === 'low' ||
    entry['derived'] !== undefined ||
    disputed(entry)
  ) {
    return null;
  }
  return checkedAt;
}

/** When a page last stated anything of the row; null when it does not say. */
function lastRead(row: HolderRow): Date | null {
  const meta = typeof row.field_meta === 'object' && row.field_meta !== null ? row.field_meta : {};
  return Object.keys(meta)
    .map((key) => statedAt(meta, key))
    .reduce((found, day) => (found === null || (day !== null && day > found) ? day : found), null);
}

/** A first day that is the day of our own read may be that read, not the day they took office. */
function readOnFirstDay(row: HolderRow, timezone: string): boolean {
  const checkedAt = statedAt(row.field_meta, 'since');
  return (
    checkedAt !== null &&
    (row.since === localDateTimeIn(timezone, checkedAt).date ||
      row.since === checkedAt.toISOString().slice(0, 10))
  );
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** A day on which a holder can have left for one whose first day is `since`. */
function endsFor(day: string | null, since: string): boolean {
  if (day === null) {
    return false;
  }
  const gap = daysBetween(day, since);
  return gap >= -1 && gap <= NEWS_MAX_AGE_DAYS;
}

/** The rows as they stood before the first of `changes`: each change undone, the newest first. */
export function rowsBefore(
  live: readonly HolderRow[],
  changes: readonly HolderChange[],
): HolderRow[] {
  const rows = new Map<string, HolderRow | null>(live.map((row) => [row.id, row]));
  for (const change of changes) {
    const row = rows.get(change.row_id) ?? null;
    if (change.op === 'insert') {
      rows.set(change.row_id, null);
    } else if (change.op === 'delete') {
      rows.set(change.row_id, { ...(change.before as HolderRow), id: change.row_id });
    } else if (row !== null) {
      rows.set(change.row_id, { ...row, ...change.before });
    }
  }
  return [...rows.values()].filter((row) => row !== null);
}

type Named = Pick<PersonRow, 'first_name' | 'last_name'>;

/**
 * Whether two people of one office may be one person under two spellings: the same last name with
 * the same first name, a nickname or an initial of it. When the earlier one is `gone`, one of the
 * two names is enough: people change a last name, and write a first name in many ways. A relative
 * who takes over is silenced with them.
 */
export function mayBeSamePerson(a: Named, b: Named, pairs: NicknamePairs, gone: boolean): boolean {
  const firstA = nameKey(a.first_name, null);
  const firstB = nameKey(b.first_name, null);
  const lastA = nameKey(null, a.last_name);
  const lastB = nameKey(null, b.last_name);
  if (firstA === null || firstB === null || lastA === null || lastB === null) {
    return true; // Names that cannot be compared are never told apart.
  }
  const sameFirst = firstA === firstB;
  if (gone) {
    return sameFirst || lastA === lastB;
  }
  const initial =
    (firstA.length === 1 || firstB.length === 1) && firstA.charAt(0) === firstB.charAt(0);
  return (
    lastA === lastB &&
    (sameFirst || initial || nicknameHit(a.first_name, b.first_name, null, null, pairs))
  );
}

/** Whether a winner's name is surely the person's: both names, or a known nickname, and no conflict. */
function isWinner(winner: string, person: PersonRow, pairs: NicknamePairs): boolean {
  const parts = parseName(winner);
  const first = nameKey(parts.first, null);
  const last = nameKey(null, parts.last);
  return (
    first !== null &&
    last !== null &&
    last === nameKey(null, person.last_name) &&
    (first === nameKey(person.first_name, null) ||
      nicknameHit(parts.first, person.first_name, parts.nickname, null, pairs)) &&
    !suffixConflict(parts.suffix, asSuffix(person.suffix)) &&
    !middleConflict(parts.middle, person.middle_name)
  );
}

/** Whether an earlier winner may be the person: the last name is enough, as for a holder who is gone. */
function mayBeWinner(winner: string, person: PersonRow): boolean {
  const last = nameKey(null, parseName(winner).last);
  return last !== null && last === nameKey(null, person.last_name);
}

function isCurrent(row: HolderRow, day: string): boolean {
  return (
    row.until === null &&
    (row.since === null || row.since <= day) &&
    (row.term_ended_on === null || row.term_ended_on >= day)
  );
}

/** A first day that can be told: stated by a page, of the last NEWS_MAX_AGE_DAYS, and not the day of our read. */
export function hasTellableStart(
  row: HolderRow,
  on: { today: string; timezone: string },
): row is HolderRow & { since: string } {
  return (
    row.since !== null &&
    isCurrent(row, on.today) &&
    daysBetween(row.since, on.today) <= NEWS_MAX_AGE_DAYS &&
    statedAt(row.field_meta, 'since') !== null &&
    !disputed(entryOf(row.field_meta, 'person')) &&
    !readOnFirstDay(row, on.timezone)
  );
}

/** The holders on file at a baseline, past ones too; a holder still to come is not one yet. */
function onFile(baseline: Baseline): HolderRow[] {
  return baseline.rows.filter((row) => row.since === null || row.since <= baseline.knownThrough);
}

type Taker = { row: HolderRow & { since: string }; person: PersonRow };

/** One office as the rule reads it: who each row is of, and who holds it now. */
class Office {
  readonly input: NewHolderInput;
  readonly now: readonly HolderRow[];
  readonly nowIds: ReadonlySet<string>;

  constructor(input: NewHolderInput) {
    this.input = input;
    this.now = input.live.filter((row) => isCurrent(row, input.today));
    this.nowIds = new Set(this.now.map((row) => this.idOf(row)));
  }

  /** The person of a row, or whom they were merged into; null when that is not known. */
  personOf(id: string): PersonRow | null {
    const { people } = this.input;
    let person = people.get(id) ?? null;
    for (let hop = 0; person !== null && person.merged_into !== null; hop += 1) {
      person = hop < MAX_MERGE_HOPS ? (people.get(person.merged_into) ?? null) : null;
    }
    return person;
  }

  idOf(row: HolderRow): string {
    return this.personOf(row.person_id)?.id ?? row.person_id;
  }

  /** Whether the person held the office before, unless a source states that they left long ago. */
  heldBefore({ row, person }: Taker, known: readonly HolderRow[]): boolean {
    const { pairs } = this.input;
    const { since } = row;
    return [...known, ...this.input.dropped].some((old) => {
      const other = this.personOf(old.person_id);
      if (other === null) {
        return true;
      }
      const left = old.until ?? old.term_ended_on;
      if (left !== null && daysBetween(left, since) > NEWS_MAX_AGE_DAYS) {
        return false; // Someone who left long ago, and may be back.
      }
      const gone = !this.nowIds.has(other.id);
      return (
        other.id === person.id ||
        mayBeSamePerson(other, person, pairs, gone) ||
        // A holder who began as late or later and is gone was a mistake, now corrected.
        (gone && old.since !== null && old.since >= since)
      );
    });
  }

  /** The last election within a year before the first day, and whether the person won one before it. */
  elections({ row, person }: Taker): { won: boolean; wonBefore: boolean } {
    const { contests, pairs, live } = this.input;
    const { since } = row;
    const past = contests.filter((contest) => contest.heldOn <= since);
    const last = past
      .filter((contest) => daysBetween(contest.heldOn, since) <= ELECTED_WITHIN_DAYS)
      .reduce<Contest | null>(
        (found, contest) => (found === null || contest.heldOn > found.heldOn ? contest : found),
        null,
      );
    const leftAfter = (day: string): boolean =>
      live.some(
        (old) =>
          old.until !== null &&
          old.until >= day &&
          daysBetween(old.until, since) > NEWS_MAX_AGE_DAYS &&
          this.idOf(old) === person.id,
      );
    return {
      won: last?.winners?.some((name) => isWinner(name, person, pairs)) ?? false,
      wonBefore: past.some(
        (contest) =>
          daysBetween(contest.heldOn, last?.heldOn ?? since) >
            (last === null ? 0 : RUNOFF_WITHIN_DAYS) &&
          (contest.winners ?? []).some((name) => mayBeWinner(name, person)) &&
          !leftAfter(contest.heldOn),
      ),
    };
  }

  /**
   * Whether a seat is known to have changed hands to this person since `baseline`. Where the number
   * of seats is known, every seat must have been accounted for before, by a holder on file or as
   * empty: else the person may have sat in the one that was not. Then as many people must have left
   * as came: with a day on which they left, or, when the person is a certified winner, with no day
   * but as holders who sat until then (`satUntil`). Where it is not known, only a stated last day
   * counts.
   */
  changedHands(taker: Taker, baseline: Baseline, won: boolean): boolean {
    const { seats, live } = this.input;
    const { since } = taker.row;
    const known = onFile(baseline);
    const holding = known.filter((row) => row.until === null);
    const heldBy = new Set(holding.map((row) => this.idOf(row)));
    if (known.length === 0 || heldBy.has(taker.person.id)) {
      return false; // No holder on file before is a first load, not a change.
    }
    const counted = seats !== null && heldBy.size <= seats;
    let empty = 0;
    if (counted && heldBy.size < seats) {
      const leftLately = new Set(
        known
          .filter((row) => endsFor(row.until, since) && !heldBy.has(this.idOf(row)))
          .map((row) => this.idOf(row)),
      );
      empty = seats - heldBy.size;
      if (empty !== baseline.vacant && empty !== leftLately.size) {
        return false;
      }
    }
    const gone = holding.filter((row) => !this.nowIds.has(this.idOf(row)));
    const ended = gone.filter(
      (row) =>
        live.some((now) => this.idOf(now) === this.idOf(row) && endsFor(now.until, since)) ||
        (counted &&
          (['term_end', 'term_ended_on'] as const).some(
            (key) => endsFor(row[key], since) && statedAt(row.field_meta, key) !== null,
          )),
    );
    const came = this.now.filter((row) => !heldBy.has(this.idOf(row)));
    const label = taker.row.seat_label;
    const sameSeat = (row: HolderRow): boolean =>
      label === null || row.seat_label === null || row.seat_label === label;
    const peopleOf = (rows: readonly HolderRow[]): number =>
      new Set(rows.map((row) => this.idOf(row))).size;
    // An empty seat has no name, so it is weighed against everyone who came.
    const room = (left: readonly HolderRow[]): boolean =>
      empty > 0
        ? peopleOf(came) <= empty + peopleOf(left)
        : peopleOf(came.filter(sameSeat)) <= peopleOf(left.filter(sameSeat));
    return room(ended) || (counted && won && room(gone.filter((row) => this.satUntil(row, since))));
  }

  /**
   * Whether someone who is gone can have held the seat until `since`: no last day or end of their
   * term is long before it, and a page still named them shortly before it. Else the roster was out
   * of date, and the winner may have held the seat for years.
   */
  satUntil(row: HolderRow, since: string): boolean {
    const { live, timezone } = this.input;
    const read = lastRead(row);
    const lastDays = live
      .filter((now) => this.idOf(now) === this.idOf(row))
      .map((now) => now.until)
      .filter((day) => day === null || row.since === null || day >= row.since) // Not an earlier term.
      .concat(row.term_end, row.term_ended_on);
    return (
      read !== null &&
      daysBetween(localDateTimeIn(timezone, read).date, since) <= NEWS_MAX_AGE_DAYS &&
      lastDays.every((day) => day === null || daysBetween(day, since) <= NEWS_MAX_AGE_DAYS)
    );
  }

  isNew(taker: Taker): boolean {
    const { previous, arrival, timezone } = this.input;
    const { row } = taker;
    const baselines = [previous];
    const before = previous.rows.find((old) => old.id === row.id);
    if (before !== undefined) {
      // On file already: news only when the day had not come yet, or had been read on that very day.
      const toCome = before.since !== null && before.since > previous.knownThrough;
      const confirmed = before.since === row.since && readOnFirstDay(before, timezone);
      if (!toCome && !confirmed) {
        return false;
      }
      const brought = arrival(row.id);
      if (brought !== null) {
        baselines.push(brought);
      }
    }
    const { won, wonBefore } = this.elections(taker);
    return (
      !wonBefore &&
      baselines.some(
        (baseline) =>
          !this.heldBefore(taker, onFile(baseline)) && this.changedHands(taker, baseline, won),
      )
    );
  }
}

/** The new holders of one office, newest first day first; empty when nothing here is surely news. */
export function newHoldersOf(input: NewHolderInput): { personId: string; since: string }[] {
  const office = new Office(input);
  const found = new Map<string, string>();
  for (const row of office.now) {
    const person = office.personOf(row.person_id);
    if (
      person === null ||
      !person.shown ||
      !hasTellableStart(row, input) ||
      (found.get(person.id) ?? '') >= row.since ||
      !office.isNew({ row, person })
    ) {
      continue;
    }
    found.set(person.id, row.since);
  }
  return [...found]
    .map(([personId, since]) => ({ personId, since }))
    .sort((a, b) =>
      a.since === b.since ? (a.personId < b.personId ? -1 : 1) : a.since < b.since ? 1 : -1,
    );
}
