// A list of officeholders that is older than the last certified vote for a seat never beats the
// winner of that vote. From the first day of the new term the names the vote replaced are held
// back, seat by seat, and stage 10 names the winners. Until that day the sitting members stay.
import type {
  BElection,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
  NameParts,
} from '@citizenrun/shared';
import type { TermStartRule } from '../../templates/schema.ts';
import { seatWinOf, startedVotes } from '../derive/holders.ts';
import type { MissingVote, StartedVote } from '../derive/holders.ts';
import {
  movedSeats,
  namedAmong,
  nameParts,
  samePersonName,
  sameSuffix,
} from '../derive/moved-seats.ts';
import type { SeatWin } from '../derive/moved-seats.ts';
import { addDays, byteOrder } from '../derive/output.ts';
import {
  UNCONFIRMED_HOLDOVER_DAYS,
  isDynamicPrintedDate,
  isFutureRunningTermEnd,
} from '../shared/turnover.ts';
import type { LaterVoteRow, ListDayRow, ListNamesRow, WantedResultRow } from './later-vote-rows.ts';
import { listedNameParts, namedBefore } from './same-on-list.ts';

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
      const changed = all && last !== undefined && last !== seen[0];
      rows.push({
        ...line,
        names,
        since: all && last !== undefined ? last : readOn,
        changed,
        ...(changed
          ? {
              added: list
                .filter((r) => r.firstSeenOn === last)
                .map((r) => r.name)
                .sort(),
            }
          : {}),
      });
      continue;
    }
    const tonight = names.map((name) => ({ name, parts: listedNameParts(name) }));
    const parts = tonight.map((entry) => entry.parts);
    const old = prior.names.map(listedNameParts);
    const added = tonight.filter((entry) => !namedBefore(entry.parts, parts, old));
    const left = [...new Set([...(prior.left ?? []), ...prior.names])]
      .filter((name) => !names.includes(name))
      .sort();
    rows.push(
      added.length > 0
        ? {
            ...line,
            names,
            since: readOn,
            changed: true,
            added: added.map(({ name }) => name),
            ...(left.length > 0 ? { left } : {}),
          }
        : { ...prior, ...line, names: [...new Set([...prior.names, ...names])].sort() },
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
  /** Everybody the list names, or has named since it last changed. */
  readonly names?: readonly string[];
  /** Who came on `day`, when the list changed. */
  readonly added?: readonly string[];
  /** Who was on the list before it changed and is not now. */
  readonly left?: readonly string[];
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
    const written = { names: names?.names ?? list.map((reading) => reading.name) };
    for (const reading of list) {
      const found = days.get(`${reading.officeKey}|${reading.nameKey}`) ?? [];
      const trustedListedOn =
        reading.listedOn !== null && !isDynamicPrintedDate(reading.listedOn, reading.readOn)
          ? reading.listedOn
          : null;
      if (trustedListedOn !== null) {
        found.push({ day: trustedListedOn, kind: 'stated', ...written });
      }
      if (names?.changed === true) {
        const { added, left } = names;
        const came = {
          ...(added === undefined ? {} : { added }),
          ...(left === undefined ? {} : { left }),
        };
        found.push({ day: names.since, kind: 'changed', ...written, ...came });
      } else if (trustedListedOn === null) {
        found.push({ day: names?.since ?? reading.readOn, kind: 'read', ...written });
      }
      days.set(`${reading.officeKey}|${reading.nameKey}`, found);
    }
  }
  return days;
}

/** What the last vote says of the names on a list. */
type VoteView = {
  readonly firstDay: string;
  readonly winners: readonly NameParts[];
  /** The winners of a board; empty for one seat, where a list of two names proves nothing. */
  readonly board: readonly NameParts[];
  readonly lost: (name: NameParts) => boolean;
  /** Whether the vote replaced this person: who lost, or held the office before. */
  readonly replaced: (name: NameParts) => boolean;
};

/**
 * Whether one of the lists behind a name shows the term that began on `firstDay`. A board's list
 * does when it names every winner. A printed date on or after `firstDay` counts when the member
 * is not a replaced prior holder or losing candidate (preserving genuinely new post-handover
 * appointees while preventing a stale page edited for another reason from beating a certified
 * winner). A first reading proves nothing while the list names somebody the vote replaced,
 * whatever the day; with other names it does when the term was well under way.
 */
function showsTerm(
  days: readonly ListDay[],
  { firstDay, winners, board, lost, replaced }: VoteView,
  memberName?: NameParts,
): boolean {
  const underWay = addDays(firstDay, UNCONFIRMED_HOLDOVER_DAYS);
  return days.some(({ day, kind, names = [], added, left = [] }) => {
    const parts = names.map(listedNameParts);
    const sitting = parts.filter((name) => !lost(name));
    if (board.length > 0 && board.every((winner) => namedAmong(winner, board, sitting)))
      return true;
    if (kind === 'stated') {
      if (day < firstDay) return false;
      if (memberName !== undefined) {
        if (lost(memberName) || replaced(memberName)) return false;
      } else if (parts.some(replaced)) {
        return false;
      }
      return true;
    }
    if (kind === 'read') return day >= underWay && !parts.some(replaced);
    if (day < firstDay) return false;
    if (added === undefined || added.some((name) => !replaced(listedNameParts(name)))) return true;
    // The list named a winner before: who follows is new there, also somebody the vote replaced.
    const gone = left.map(listedNameParts).filter((name) => !lost(name));
    return winners.some(
      (winner) => namedAmong(winner, winners, gone) && !namedAmong(winner, winners, sitting),
    );
  });
}

/**
 * Whether the listed person can have won a vote whose result is not on file: a list first gave the
 * name on or after the day of that vote, and the person's own term has not ended.
 */
function mayHaveWonSince(
  { row, name, days }: Sitting,
  missing: readonly MissingVote[],
  today: string,
): boolean {
  const ends = [row.term_end, row.term_ended_on ?? null];
  if (ends.some((day) => day !== null && day <= today)) return false;
  const isNamed = (list: readonly string[]): boolean =>
    namedAmong(name, [name], list.map(listedNameParts));
  return missing.some(
    (vote) =>
      (vote.among === null || isNamed(vote.among)) &&
      days.some(
        ({ day, kind, added }) =>
          day >= vote.day && (kind !== 'changed' || added === undefined || isNamed(added)),
      ),
  );
}

export type LaterVoteInput = {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  /** The certified votes whose winners have taken their seats, newest first. */
  readonly votesOf: (officeKey: string) => readonly StartedVote[];
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  /** The days of the lists behind a holder row; empty when nothing is known. */
  readonly daysOf: (holder: BOfficeholder) => readonly ListDay[];
  /** Whether this person is known to have held the office at some day before `firstDay`. */
  readonly heldBefore?: (officeKey: string, name: NameParts, firstDay: string) => boolean;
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
  /** Why nobody is held back although the vote has other names than the list. */
  readonly doubt:
    | 'older_list_undecided'
    | 'older_list_seats_wrong'
    | 'first_day_unknown'
    | 'later_vote_missing'
    | null;
  /** The members on a list that is later than the first day of the term. */
  readonly later: readonly Sitting[];
  /** Who can have won a later vote of the seat with no result on file (`mayHaveWonSince`). */
  readonly since: readonly Sitting[];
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
  input: LaterVoteInput,
  office: BOffice,
  members: readonly Sitting[],
): Replaced | null {
  const { seats } = office;
  const votes = input.votesOf(office.slug);
  // Connecticut limits one party's seats on a board, so its counts alone name no winners.
  if (input.state === 'CT' && seats > 1) return null;
  const last = seats === 1 ? lastVoteOfSeat(votes) : votes.find((vote) => !vote.special);
  if (last === undefined || last.term !== 'running') return null;
  const lastDay = last.result.election_date;
  const { firstDay } = last;
  const names = members.map((member) => member.name);
  const partsIn = (list: readonly StartedVote[]): NameParts[] => winnerNames(list).map(nameParts);

  const full = votes.filter((vote) => !vote.special);
  const lastVotes =
    seats === 1 ? [last] : full.filter((vote) => vote.result.election_date === lastDay);
  const winners = partsIn(lastVotes);
  const running = partsIn(full.filter((vote) => vote.term === 'running'));
  const over = partsIn(full.filter((vote) => vote.term === 'over'));
  const lost = lastVotes.flatMap((vote) =>
    vote.others.map((candidate) => nameParts(candidate.name)),
  );
  // A father and a son who both stood are told apart by the suffix.
  const isExactly = (name: NameParts, side: readonly NameParts[]): boolean =>
    side.some((other) => samePersonName(name, other) && sameSuffix(name, other));
  const onlyLost = (name: NameParts): boolean => isExactly(name, lost) && !isExactly(name, winners);
  const isOneOf = (name: NameParts, side: readonly NameParts[]): boolean =>
    namedAmong(name, [name], side);

  const view: VoteView = {
    firstDay,
    winners,
    board: seats === 1 ? [] : winners,
    lost: onlyLost,
    replaced: (name) =>
      onlyLost(name) ||
      (!isOneOf(name, winners) &&
        (isOneOf(name, lost) ||
          (!isOneOf(name, running) &&
            (isOneOf(name, over) || input.heldBefore?.(office.slug, name, firstDay) === true)))),
  };
  const later = members.filter((member) => showsTerm(member.days, view, member.name));
  // A list that still names the winner shows no later vote.
  const since = names.some((name) => namedAmong(name, names, winners) && !onlyLost(name))
    ? []
    : members.filter(
        (member) => !later.includes(member) && mayHaveWonSince(member, last.missing, input.today),
      );
  const older = members.filter((member) => !later.includes(member) && !since.includes(member));
  const kept = {
    winners: winnerNames(lastVotes),
    later,
    since,
    firstDay,
    gone: [],
    lacksWinner: null,
    doubt: since.length > 0 ? ('later_vote_missing' as const) : null,
  };
  if (older.length === 0) return kept;
  // More winners than seats: the number of seats is wrong, so nothing says who has left.
  if (winners.length > seats) return { ...kept, doubt: 'older_list_seats_wrong' };

  // Where a newer list of the office was read too, it stands: it can leave a winner out.
  const present = names.filter((name) => !onlyLost(name));
  const missing =
    later.length + since.length > 0
      ? 0
      : winners.filter((winner) => !namedAmong(winner, winners, present)).length;

  const gone: Sitting[] = [];
  const ended: Sitting[] = [];
  const open: Sitting[] = [];
  let staying = later.length + since.length;
  for (const member of older) {
    const isIn = (side: readonly NameParts[]): boolean => namedAmong(member.name, names, side);
    const hasWon = isIn(winners) && !onlyLost(member.name);
    const { term_end: termEnd, since } = member.row;
    const termEndedOn = member.row.term_ended_on ?? null;
    const heldPastEnd = termEndedOn !== null && termEndedOn <= input.today;
    // Whose own first day is in this term sits by it, elected or not. A printed end day strictly
    // beyond the 31-day outgoing-term grace window also protects the sitting member (an old page
    // printing an outgoing term end up to 31 days after firstDay is the end of the old term).
    if (
      hasWon ||
      (since !== null && since >= firstDay) ||
      (!heldPastEnd && isFutureRunningTermEnd(termEnd, firstDay))
    ) {
      staying += 1;
    } else if (seats === 1 || isIn(lost)) gone.push(member);
    else if (termEnd !== null) ended.push(member);
    else if (member.row.seat_up_next === true) ended.push(member);
    else if (isIn(running)) staying += 1;
    else if (isIn(over)) ended.push(member);
    else open.push(member);
  }
  const free = seats - staying - missing;
  const isFull = ended.length + open.length > free;
  // A member whose term is over stays while no winner needs the seat.
  if (isFull) gone.push(...ended);
  if (isFull && free <= 0) gone.push(...open);
  // Without a cited first day the vote alone removes nobody: the member's own cited term end does,
  // or a list of the new term, which names the winner.
  const shown = seats === 1 ? names : later.map((member) => member.name);
  const newList =
    winners.length > 0 && winners.every((winner) => namedAmong(winner, winners, shown));
  const mayGo = ({ row }: Sitting): boolean =>
    row.term_end !== null &&
    row.term_end <= input.today &&
    row.field_meta['term_end'] !== undefined;
  if (!last.cited && !newList && !gone.every(mayGo)) return { ...kept, doubt: 'first_day_unknown' };
  return {
    ...kept,
    gone,
    lacksWinner: missing > 0 ? lastDay : null,
    doubt: isFull && free > 0 && open.length > free ? 'older_list_undecided' : kept.doubt,
  };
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
  const electionsByOffice = new Map<string, BElection[]>();
  for (const election of input.elections) {
    const list = electionsByOffice.get(election.office_key) ?? [];
    list.push(election);
    electionsByOffice.set(election.office_key, list);
  }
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
            elections: electionsByOffice.get(officeKey) ?? [],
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
 * says who, all of them stay and the office is counted. Nobody goes while the first day of the term
 * is not cited, or when the vote has more winners than the office has seats. On one seat a person
 * stays who can have won a later vote with no result on file (`mayHaveWonSince`).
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

  /** True when a list of the other office names the person there. */
  const holdsOther = (member: Sitting, win: SeatWin): boolean =>
    (sittingByOffice.get(win.officeKey) ?? []).some((row) => samePersonName(row.name, member.name));

  /** True when a runoff with no result on file can have given that seat to somebody else. */
  const isUndecided = (win: SeatWin): boolean =>
    votesOf(win.officeKey).some(
      (vote) =>
        vote.result.source_key === win.resultKey &&
        vote.missing.some(({ day }) => day === vote.result.election_date),
    );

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
        win.winners.length <= (offices.get(win.officeKey)?.seats ?? 0) &&
        ((win.cited && !isUndecided(win)) || holdsOther(member, win)) &&
        member.days.every(({ day }) => day < win.firstDay) &&
        !holdsBoth(member, everyone, win)
      );
    });
    const members = everyone.filter((member) => !moved.includes(member));

    const replaced = seatsKnown(office) ? replacedBy(input, office, members) : null;
    for (const member of replaced?.later ?? []) {
      const day = newest(
        member.days.flatMap(({ day: known, kind }) => (kind === 'read' ? [] : [known])),
      );
      if (day !== null && replaced !== null && day >= replaced.firstDay) {
        laterDays.push({ holder_key: member.row.source_key, listed_on: day });
      }
    }
    // Stage 10 compares this day with the first day of the term, and leaves the list from then on.
    if (replaced !== null) {
      for (const { row, days } of replaced.since) {
        laterDays.push({
          holder_key: row.source_key,
          listed_on: days.reduce((last, { day }) => (day > last ? day : last), replaced.firstDay),
        });
      }
    }
    const doubt = replaced?.doubt ?? null;
    if (doubt !== null) bump(doubt, 1);
    if (doubt === 'first_day_unknown') bump(`${doubt}:${office.office_type_id}`, 1);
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

export type WantedResultsInput = {
  readonly today: string;
  readonly offices: readonly Pick<BOffice, 'slug'>[];
  readonly elections: readonly Pick<BElection, 'office_key' | 'election_date' | 'kind'>[];
  readonly results: readonly Pick<BResult, 'office_key' | 'election_date' | 'certified'>[];
  readonly readings: readonly ListReading[];
};

export type WantedResultsOutput = {
  readonly rows: readonly WantedResultRow[];
  readonly counts: Readonly<Record<string, number>>;
};

const WANTED_ELECTION_KINDS: ReadonlySet<BElection['kind']> = new Set([
  'general',
  'general_runoff',
  'special',
]);

/**
 * Nightly wanted-results check: identifies every board/office whose list carries a filing or
 * edition date (`listedOn`) strictly older than a past election (`election_date <= today`) that
 * has no certified result on file. Emits a deduplicated, PII-free queue sorted by office key so
 * search/collection passes know which missing election counts to fetch next.
 */
export function findWantedResults(input: WantedResultsInput): WantedResultsOutput {
  const knownOffices = new Set(input.offices.map((office) => office.slug));
  const certifiedByOfficeDate = new Set<string>();
  for (const result of input.results) {
    if (!result.certified) continue;
    certifiedByOfficeDate.add(`${result.office_key}|${result.election_date}`);
  }

  // Track the newest stated list date (`listedOn`) per office across all list readings.
  const newestListByOffice = new Map<string, { readonly day: string; readonly source: string }>();
  for (const reading of input.readings) {
    if (reading.listedOn === null) continue;
    if (!knownOffices.has(reading.officeKey)) continue;
    const prev = newestListByOffice.get(reading.officeKey);
    if (
      prev === undefined ||
      reading.listedOn > prev.day ||
      (reading.listedOn === prev.day && byteOrder(reading.list, prev.source) < 0)
    ) {
      newestListByOffice.set(reading.officeKey, {
        day: reading.listedOn,
        source: reading.list.slice(0, 200),
      });
    }
  }

  // For each office with a stated list date, find the latest past election after `list_date`
  // that lacks a certified result on file.
  const missingVoteByOffice = new Map<string, string>();
  for (const election of input.elections) {
    if (!WANTED_ELECTION_KINDS.has(election.kind)) continue;
    if (election.election_date > input.today) continue;
    const listed = newestListByOffice.get(election.office_key);
    if (listed === undefined) continue;
    if (election.election_date <= listed.day) continue;
    if (certifiedByOfficeDate.has(`${election.office_key}|${election.election_date}`)) continue;
    const prevDate = missingVoteByOffice.get(election.office_key);
    if (prevDate === undefined || election.election_date > prevDate) {
      missingVoteByOffice.set(election.office_key, election.election_date);
    }
  }

  const rows: WantedResultRow[] = [];
  for (const [officeKey, electionDate] of missingVoteByOffice) {
    const listed = newestListByOffice.get(officeKey);
    if (listed === undefined) continue;
    rows.push({
      office_key: officeKey,
      election_date: electionDate,
      list_date: listed.day,
      list_source: listed.source,
    });
  }
  rows.sort(
    (a, b) => byteOrder(a.office_key, b.office_key) || byteOrder(a.election_date, b.election_date),
  );
  return {
    rows,
    counts: rows.length > 0 ? { wanted_results_queued: rows.length } : {},
  };
}
