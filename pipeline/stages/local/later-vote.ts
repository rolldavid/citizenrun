// A list of officeholders that is older than the last certified vote for a seat never beats the
// winner of that vote. From the first day of the new term the names the vote replaced are held
// back, seat by seat, and stage 10 names the winners. Until that day the sitting members stay.
import { IsoDateSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import type {
  BElection,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
  NameParts,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { TermStartRule } from '../../templates/schema.ts';
import { seatWinOf, startedVotes } from '../derive/holders.ts';
import type { StartedVote } from '../derive/holders.ts';
import {
  movedSeats,
  namedAmong,
  nameParts,
  samePersonName,
  sameSuffix,
} from '../derive/moved-seats.ts';
import type { SeatWin } from '../derive/moved-seats.ts';
import { addDays, byteOrder } from '../derive/output.ts';
import { UNCONFIRMED_HOLDOVER_DAYS } from '../shared/turnover.ts';

/** One name a list gives one office, as read tonight. */
export type ListReading = {
  readonly officeKey: string;
  readonly name: string;
  /** The normalized name (`holderNameKey`). */
  readonly nameKey: string;
  /** The list that gives the name: its directory, its address or its record system. */
  readonly list: string;
  /** The day the list itself is from, when it says one. */
  readonly listedOn: string | null;
  /** The day a directory first gave this name, when that is kept. */
  readonly firstSeenOn: string | null;
  /** The day the list was read. */
  readonly readOn: string;
};

/** One line of the stage's `list_names` file: since when a list names these people on an office. */
export const ListNamesRowSchema = z.strictObject({
  office_key: SlugSchema,
  list: z.string().min(1).max(2100),
  names: z.array(z.string().min(1).max(600)).min(1),
  /** The day a new name came, or the day of the first reading while none has. */
  since: IsoDateSchema,
  /** False while `since` is only the day of the first reading: the names can be older. */
  changed: z.boolean(),
  read_on: IsoDateSchema,
});
export type ListNamesRow = z.infer<typeof ListNamesRowSchema>;

/** How long a list that was not read again keeps its line. */
const LIST_NAMES_KEEP_DAYS = 400;

const newest = (days: readonly string[]): string | null =>
  days.reduce<string | null>((max, day) => (max === null || day > max ? day : max), null);

/** The readings of tonight by office and list. */
function byList(readings: readonly ListReading[]): Map<string, ListReading[]> {
  const lists = new Map<string, ListReading[]>();
  for (const reading of readings) {
    const key = `${reading.officeKey}|${reading.list}`;
    const list = lists.get(key) ?? [];
    list.push(reading);
    lists.set(key, list);
  }
  return lists;
}

/**
 * Since when each list gives an office its names. Reading an unchanged list again proves nothing,
 * and neither does a name that is missing for a night: only a person the list did not name before
 * makes it a newer list.
 */
export function trackListNames(
  readings: readonly ListReading[],
  before: readonly ListNamesRow[],
  today: string,
): ListNamesRow[] {
  const known = new Map(before.map((row) => [`${row.office_key}|${row.list}`, row]));
  const rows: ListNamesRow[] = [];
  for (const [key, list] of byList(readings)) {
    const [first] = list;
    if (first === undefined) continue;
    const names = [...new Set(list.map((reading) => reading.name))].sort();
    const readOn = newest(list.map((reading) => reading.readOn)) ?? first.readOn;
    const prior = known.get(key);
    known.delete(key);
    const line = { office_key: first.officeKey, list: first.list, read_on: readOn };
    if (prior === undefined) {
      const seen = list.flatMap((r) => (r.firstSeenOn === null ? [] : [r.firstSeenOn])).sort();
      const all = seen.length === list.length;
      const last = seen.at(-1);
      rows.push({
        ...line,
        names,
        since: all && last !== undefined ? last : readOn,
        changed: all && last !== undefined && last !== seen[0],
      });
      continue;
    }
    const parts = names.map(nameParts);
    const old = prior.names.map(nameParts);
    const added = parts.filter((name) => !namedAmong(name, parts, old));
    rows.push(
      added.length > 0
        ? { ...line, names, since: readOn, changed: true }
        : {
            ...line,
            names: [...new Set([...prior.names, ...names])].sort(),
            since: prior.since,
            changed: prior.changed,
          },
    );
  }
  const oldest = addDays(today, -LIST_NAMES_KEEP_DAYS);
  for (const row of known.values()) if (row.read_on >= oldest) rows.push(row);
  return rows.sort((a, b) => byteOrder(a.office_key, b.office_key) || byteOrder(a.list, b.list));
}

export type ListDay = {
  readonly day: string;
  /**
   * `stated`: the list gives this day itself. `changed`: on this day it first named somebody new.
   * `read`: the first reading; the names can be older.
   */
  readonly kind: 'stated' | 'changed' | 'read';
};

/** The days of the lists behind each name, by `<office>|<name key>`. */
export function listDays(
  readings: readonly ListReading[],
  tracked: readonly ListNamesRow[],
): Map<string, ListDay[]> {
  const since = new Map(tracked.map((row) => [`${row.office_key}|${row.list}`, row]));
  const days = new Map<string, ListDay[]>();
  for (const [key, list] of byList(readings)) {
    const names = since.get(key);
    for (const reading of list) {
      const found = days.get(`${reading.officeKey}|${reading.nameKey}`) ?? [];
      if (reading.listedOn !== null) found.push({ day: reading.listedOn, kind: 'stated' });
      if (names?.changed === true) found.push({ day: names.since, kind: 'changed' });
      else if (reading.listedOn === null) {
        found.push({ day: names?.since ?? reading.readOn, kind: 'read' });
      }
      days.set(`${reading.officeKey}|${reading.nameKey}`, found);
    }
  }
  return days;
}

/**
 * Whether one of the lists behind a name can show the term that began on `firstDay`: it is from
 * that day or later. A first reading proves it only when the term was well under way, for a page
 * can stay as it was for weeks.
 */
function showsTerm(days: readonly ListDay[], firstDay: string): boolean {
  const underWay = addDays(firstDay, UNCONFIRMED_HOLDOVER_DAYS);
  return days.some(({ day, kind }) => day >= (kind === 'read' ? underWay : firstDay));
}

/** One line of the stage's `list_days` file: a holder whose list is later than the last vote. */
export const ListDayRowSchema = z.strictObject({
  holder_key: SourceKeySchema,
  listed_on: IsoDateSchema,
});
export type ListDayRow = z.infer<typeof ListDayRowSchema>;

/** One line of the stage's `later_votes` file: an office whose list is older than its last vote. */
export const LaterVoteRowSchema = z.strictObject({
  office_key: SlugSchema,
  /** The day of the office's last vote when the list is older and lacks a winner; else null. */
  election_date: IsoDateSchema.nullable(),
  /** A holder row of the older list. */
  list_row: SourceKeySchema,
  /** The winners of that vote: beside the holders kept, only they can sit there. */
  winners: z.array(z.string().min(1).max(300)),
  /** The names held back because the vote replaced them. */
  replaced: z.array(z.string().min(1).max(300)),
  /** The names held back because they took another seat of the body. */
  moved: z.array(z.string().min(1).max(300)),
});
export type LaterVoteRow = z.infer<typeof LaterVoteRowSchema>;

export type LaterVoteInput = {
  readonly state: string;
  readonly offices: readonly BOffice[];
  /** The certified votes whose winners have taken their seats, newest first. */
  readonly votesOf: (officeKey: string) => readonly StartedVote[];
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  /** The days of the lists behind a holder row; empty when nothing is known. */
  readonly daysOf: (holder: BOfficeholder) => readonly ListDay[];
};

export type LaterVoteOutput = {
  readonly officeholders: readonly BOfficeholder[];
  readonly rows: readonly LaterVoteRow[];
  readonly held: readonly BOfficeholder[];
  /** The holders whose list names somebody else than the vote and is later than its first day. */
  readonly listDays: readonly ListDayRow[];
  readonly counts: Readonly<Record<string, number>>;
};

/** A person's name in its parts, as the record or else the written name gives them. */
export function partsOf(person: BPerson): NameParts {
  const written = nameParts(person.name);
  const suffix = person.suffix ?? null;
  const parsed =
    written.suffix === null && suffix !== null ? nameParts(`${person.name} ${suffix}`) : written;
  if ((person.first_name ?? null) === null && (person.last_name ?? null) === null) return parsed;
  return {
    ...parsed,
    first: person.first_name ?? null,
    middle: person.middle_name ?? parsed.middle,
    last: person.last_name ?? null,
  };
}

/** Whether the office's number of seats is known: a stand-in of one seat decides nothing. */
function seatsKnown(office: BOffice): boolean {
  return !office.placeholder && office.seat_count_known !== false && office.seats_known !== false;
}

/** One current holder of an office with the days of the lists behind it. */
type Sitting = {
  readonly row: BOfficeholder;
  readonly written: string;
  readonly name: NameParts;
  readonly days: readonly ListDay[];
  readonly url: string | null;
};

type Replaced = {
  readonly gone: readonly Sitting[];
  readonly winners: readonly string[];
  /** The day of the last vote when the list lacks one of its winners. */
  readonly lacksWinner: string | null;
  readonly undecided: boolean;
  /** The members on a list that is later than the first day of the term. */
  readonly later: readonly Sitting[];
  readonly firstDay: string;
};

/** The one vote that fills an office's only seat today. */
export function lastVoteOfSeat(votes: readonly StartedVote[]): StartedVote | undefined {
  // Who won the rest of a term leaves when the next full term begins, also when both were voted
  // on together.
  return votes.find(
    (vote) =>
      !vote.special ||
      !votes.some((full) => !full.special && vote.result.election_date < full.firstDay),
  );
}

const winnerNames = (votes: readonly StartedVote[]): string[] =>
  votes.flatMap((vote) => vote.winners.map((winner) => winner.name));

/** Who of an office's members the last vote replaced; null when it has none that counts. */
function replacedBy(
  state: string,
  office: BOffice,
  members: readonly Sitting[],
  votes: readonly StartedVote[],
): Replaced | null {
  const { seats } = office;
  // Connecticut limits one party's seats on a board, so its counts alone name no winners.
  if (state === 'CT' && seats > 1) return null;
  const last = seats === 1 ? lastVoteOfSeat(votes) : votes.find((vote) => !vote.special);
  if (last === undefined || last.term !== 'running') return null;
  const lastDay = last.result.election_date;
  const { firstDay } = last;
  const older = members.filter((member) => !showsTerm(member.days, firstDay));
  const later = members.filter((member) => !older.includes(member));

  const full = votes.filter((vote) => !vote.special);
  const lastVotes =
    seats === 1 ? [last] : full.filter((vote) => vote.result.election_date === lastDay);
  const won = winnerNames(lastVotes);
  const base = { winners: won, later, firstDay };
  if (older.length === 0) return { ...base, gone: [], lacksWinner: null, undecided: false };

  const names = members.map((member) => member.name);
  const partsIn = (list: readonly StartedVote[]): NameParts[] => winnerNames(list).map(nameParts);
  const winners = partsIn(lastVotes);
  // A board seat filled for the rest of a term on that day or later is taken too.
  const rest =
    seats === 1 ? [] : votes.filter((vote) => vote.special && vote.result.election_date >= lastDay);
  const running = partsIn(full.filter((vote) => vote.term === 'running'));
  const over = partsIn(full.filter((vote) => vote.term === 'over'));
  const lost = [...lastVotes, ...rest].flatMap((vote) =>
    vote.others.map((candidate) => nameParts(candidate.name)),
  );
  // A father and a son who both stood are told apart by the suffix.
  const isExactly = (name: NameParts, side: readonly NameParts[]): boolean =>
    side.some((other) => samePersonName(name, other) && sameSuffix(name, other));
  const onlyLost = (name: NameParts): boolean => isExactly(name, lost) && !isExactly(name, winners);
  // Where a newer list of the office was read too, it stands: it can leave a winner out.
  const needed = [...winners, ...partsIn(rest)];
  const present = names.filter((name) => !onlyLost(name));
  const missing =
    later.length > 0 ? 0 : needed.filter((winner) => !namedAmong(winner, needed, present)).length;

  const gone: Sitting[] = [];
  const ended: Sitting[] = [];
  const open: Sitting[] = [];
  let staying = later.length;
  for (const member of older) {
    const isIn = (side: readonly NameParts[]): boolean => namedAmong(member.name, names, side);
    const hasWon = isIn(winners) && !onlyLost(member.name);
    const { term_end: termEnd, since } = member.row;
    // Whose own first day is in this term sits by it, elected or not.
    if (hasWon || (since !== null && since >= firstDay)) staying += 1;
    else if (seats === 1 || isIn(lost)) gone.push(member);
    else if (termEnd !== null) {
      if (termEnd > firstDay) staying += 1;
      else ended.push(member);
    } else if (member.row.seat_up_next === true) ended.push(member);
    else if (isIn(running)) staying += 1;
    else if (isIn(over)) ended.push(member);
    else open.push(member);
  }
  const free = seats - staying - missing;
  const lacksWinner = missing > 0 ? lastDay : null;
  // A member whose term is over stays while no winner needs the seat.
  if (ended.length + open.length <= free) return { ...base, gone, lacksWinner, undecided: false };
  gone.push(...ended);
  const undecided = free > 0 && open.length > free;
  if (free <= 0) gone.push(...open);
  return { ...base, gone, lacksWinner, undecided };
}

/** The started votes of each office (`startedVotes`), worked out once and only when asked for. */
export function startedVotesByOffice(input: {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  readonly elections: readonly BElection[];
  readonly termStarts: ReadonlyMap<string, TermStartRule>;
}): (officeKey: string) => readonly StartedVote[] {
  const resultsByOffice = new Map<string, BResult[]>();
  for (const result of input.results) {
    const list = resultsByOffice.get(result.office_key) ?? [];
    list.push(result);
    resultsByOffice.set(result.office_key, list);
  }
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const electionsByKey = new Map<string, BElection>(
    input.elections.map((election) => [election.source_key, election]),
  );
  const votesByOffice = new Map<string, readonly StartedVote[]>();
  return (officeKey) => {
    const known = votesByOffice.get(officeKey);
    if (known !== undefined) return known;
    const office = offices.get(officeKey);
    const results = resultsByOffice.get(officeKey);
    const votes =
      office === undefined || results === undefined
        ? []
        : startedVotes({
            office,
            state: input.state,
            results,
            electionsByKey,
            rule: input.termStarts.get(officeKey) ?? null,
            today: input.today,
          });
    votesByOffice.set(officeKey, votes);
    return votes;
  };
}

/**
 * Holds back the names of lists that a later certified vote has replaced.
 *
 * On an office of one seat that is the whole list. On a board only the members the vote can have
 * replaced go: who stood and lost; when the winners need the room, whose term is over; and when no
 * seat is left beside them, everybody else. When only some of the others can have left and nothing
 * says who, all of them stay and the office is counted.
 */
export function holdListsOlderThanVote(input: LaterVoteInput): LaterVoteOutput {
  const counts: Record<string, number> = {};
  const bump = (name: string, by: number): void => {
    if (by > 0) counts[name] = (counts[name] ?? 0) + by;
  };
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const { votesOf } = input;
  const movedTo = movedSeats(input.offices, (officeKey) => votesOf(officeKey).map(seatWinOf));

  const people = new Map(input.people.map((person) => [person.source_key, person]));
  const sittingByOffice = new Map<string, Sitting[]>();
  for (const row of input.officeholders) {
    if (row.until !== null) continue;
    const person = people.get(row.person_key);
    const days = input.daysOf(row);
    if (person === undefined || days.length === 0) continue;
    const list = sittingByOffice.get(row.office_key) ?? [];
    list.push({
      row,
      written: person.name,
      name: partsOf(person),
      days,
      url: row.field_meta['person']?.source_url ?? null,
    });
    sittingByOffice.set(row.office_key, list);
  }

  /**
   * True when the place counts the holder of the other office among the members of this one: one
   * list gives the person both, or this list also names who held the other office before.
   */
  const holdsBoth = (member: Sitting, board: readonly Sitting[], win: SeatWin): boolean => {
    const other = sittingByOffice.get(win.officeKey) ?? [];
    if (
      member.url !== null &&
      other.some((row) => row.url === member.url && samePersonName(row.name, member.name))
    ) {
      return true;
    }
    const previous = votesOf(win.officeKey).find(
      (vote) => vote.result.election_date < win.electionDate,
    );
    const before = [
      ...other.map((row) => row.name),
      ...(previous === undefined ? [] : winnerNames([previous]).map(nameParts)),
    ].filter((name) => !samePersonName(name, member.name));
    return board.some(
      (row) => row !== member && before.some((name) => samePersonName(name, row.name)),
    );
  };

  const heldKeys = new Set<string>();
  const rows: LaterVoteRow[] = [];
  const laterDays: ListDayRow[] = [];
  for (const [officeKey, everyone] of sittingByOffice) {
    const office = offices.get(officeKey);
    if (office === undefined) continue;

    const moved = everyone.filter((member) => {
      const win = movedTo(officeKey, null, member.name);
      // Only a term that began after every list of the old seat was made opens it. A list of
      // unknown age, or one that counts the other office as a member, leaves the person on both.
      return (
        win?.running === true &&
        member.days.every(({ day }) => day < win.firstDay) &&
        !holdsBoth(member, everyone, win)
      );
    });
    const members = everyone.filter((member) => !moved.includes(member));

    const replaced = seatsKnown(office)
      ? replacedBy(input.state, office, members, votesOf(officeKey))
      : null;
    for (const member of replaced?.later ?? []) {
      const day = newest(
        member.days.flatMap(({ day: known, kind }) => (kind === 'read' ? [] : [known])),
      );
      if (day !== null && replaced !== null && day >= replaced.firstDay) {
        laterDays.push({ holder_key: member.row.source_key, listed_on: day });
      }
    }
    bump('older_list_undecided', replaced?.undecided === true ? 1 : 0);
    const gone = replaced?.gone ?? [];
    const lacksWinner = replaced?.lacksWinner ?? null;
    bump('older_list_replaced', gone.length);
    bump('older_list_moved_seat', moved.length);
    for (const member of [...gone, ...moved]) heldKeys.add(member.row.source_key);
    const listRow = gone[0] ?? members[0] ?? moved[0];
    if (listRow === undefined || (gone.length + moved.length === 0 && lacksWinner === null)) {
      continue;
    }
    rows.push({
      office_key: officeKey,
      election_date: lacksWinner,
      winners: [...(replaced?.winners ?? [])],
      list_row: listRow.row.source_key,
      replaced: gone.map((member) => member.written),
      moved: moved.map((member) => member.written),
    });
  }

  const held = input.officeholders.filter((row) => heldKeys.has(row.source_key));
  return {
    officeholders:
      held.length === 0
        ? input.officeholders
        : input.officeholders.filter((row) => !heldKeys.has(row.source_key)),
    rows: rows.sort((a, b) => byteOrder(a.office_key, b.office_key)),
    held,
    listDays: laterDays.sort((a, b) => byteOrder(a.holder_key, b.holder_key)),
    counts,
  };
}
