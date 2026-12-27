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
import { movedSeats, namedAmong, nameParts, samePersonName } from '../derive/moved-seats.ts';

/** What a list says of one name on one office, as far as its day goes. */
export type ListEntry = {
  readonly officeKey: string;
  /** The normalized name (`holderNameKey`). */
  readonly nameKey: string;
  /** The list that gives the name: its directory or its address. */
  readonly list: string;
  /** The day the list itself is from, when it says one. */
  readonly listedOn: string | null;
  /** The day the list first gave this name, when that is kept. */
  readonly firstSeenOn: string | null;
  /** The day the list was read. */
  readonly readOn: string;
};

export type ListDay = {
  /** The newest day by which a list gave the name. */
  readonly day: string;
  /** The newest day a list itself states, or null. */
  readonly statedDay: string | null;
};

const newest = (days: readonly string[]): string | null =>
  days.reduce<string | null>((max, day) => (max === null || day > max ? day : max), null);

/**
 * The day of the list behind each name, by `<office>|<name key>`. A list's own day counts when it
 * has one. A list with none is as old as its newest name on the office, since reading an unchanged
 * page again proves nothing, and as old as its reading when that is not kept. Of two lists that
 * give a name the newer counts.
 */
export function listDays(entries: readonly ListEntry[]): Map<string, ListDay> {
  const lists = new Map<string, ListEntry[]>();
  for (const entry of entries) {
    const key = `${entry.officeKey}|${entry.list}`;
    const list = lists.get(key) ?? [];
    list.push(entry);
    lists.set(key, list);
  }
  const days = new Map<string, ListDay>();
  for (const list of lists.values()) {
    const seen = list.flatMap((entry) => (entry.firstSeenOn === null ? [] : [entry.firstSeenOn]));
    const lastNewName = seen.length === list.length ? newest(seen) : null;
    for (const entry of list) {
      const key = `${entry.officeKey}|${entry.nameKey}`;
      const day = entry.listedOn ?? lastNewName ?? entry.readOn;
      const before = days.get(key);
      const stated = [before?.statedDay ?? null, entry.listedOn].filter((d) => d !== null);
      days.set(key, {
        day: before !== undefined && before.day > day ? before.day : day,
        statedDay: newest(stated),
      });
    }
  }
  return days;
}

/** One line of the stage's `list_days` file: a holder whose list states its own day. */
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
  /** The people held back because the vote replaced them. */
  replaced: z.array(SourceKeySchema),
  /** The people held back because they took another seat of the body. */
  moved: z.array(SourceKeySchema),
});
export type LaterVoteRow = z.infer<typeof LaterVoteRowSchema>;

export type LaterVoteInput = {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  readonly elections: readonly BElection[];
  readonly termStarts: ReadonlyMap<string, TermStartRule>;
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  /** The day of the list behind a holder row. */
  readonly dayOf: (holder: BOfficeholder) => ListDay | null;
};

export type LaterVoteOutput = {
  readonly officeholders: readonly BOfficeholder[];
  readonly rows: readonly LaterVoteRow[];
  readonly held: readonly BOfficeholder[];
  readonly counts: Readonly<Record<string, number>>;
};

function partsOf(person: BPerson): NameParts {
  const parsed = nameParts(person.name);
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

/** One current holder of an office with the day of the list behind it. */
type Sitting = {
  readonly row: BOfficeholder;
  readonly name: NameParts;
  readonly day: ListDay;
  readonly url: string | null;
};

type Replaced = {
  readonly gone: readonly Sitting[];
  /** The day of the last vote when the list lacks one of its winners. */
  readonly lacksWinner: string | null;
  readonly undecided: boolean;
};

/** Who of an office's members the last vote replaced; null when no list is older than the vote. */
function replacedBy(
  state: string,
  office: BOffice,
  members: readonly Sitting[],
  votes: readonly StartedVote[],
): Replaced | null {
  const { seats } = office;
  // Connecticut limits one party's seats on a board, so its counts alone name no winners.
  if (state === 'CT' && seats > 1) return null;
  const last = votes.find((vote) => !vote.special || seats === 1);
  if (last === undefined || last.term !== 'running') return null;
  const lastDay = last.result.election_date;
  const newTerm = last.startsOn ?? lastDay;
  const older = members.filter((member) => member.day.day < newTerm);
  if (older.length === 0) return null;

  const names = members.map((member) => member.name);
  const winnersOf = (list: readonly StartedVote[]): NameParts[] =>
    list.flatMap((vote) => vote.winners.map((winner) => nameParts(winner.name)));
  const lastVotes = votes.filter((vote) => vote.result.election_date === lastDay);
  // A seat filled for the rest of a term on that day or later is taken too.
  const winners = winnersOf([
    ...lastVotes,
    ...votes.filter((vote) => vote.special && vote.result.election_date > lastDay),
  ]);
  const running = winnersOf(votes.filter((vote) => vote.term === 'running'));
  const over = winnersOf(votes.filter((vote) => vote.term === 'over'));
  const lost = lastVotes.flatMap((vote) =>
    vote.others.map((candidate) => nameParts(candidate.name)),
  );
  // Where a newer list of the office was read too, it stands: it can leave a winner out.
  const missing =
    older.length < members.length
      ? 0
      : winners.filter((winner) => !namedAmong(winner, winners, names)).length;

  const gone: Sitting[] = [];
  const ended: Sitting[] = [];
  const open: Sitting[] = [];
  let staying = members.length - older.length;
  for (const member of older) {
    const isIn = (side: readonly NameParts[]): boolean => namedAmong(member.name, names, side);
    const termEnd = member.row.term_end;
    // A first day after the vote is this very term, whoever fills it.
    const since = member.row.since;
    if (isIn(winners) || (since !== null && since >= lastDay)) staying += 1;
    else if (seats === 1 || isIn(lost)) gone.push(member);
    else if (termEnd !== null) {
      if (termEnd > newTerm) staying += 1;
      else ended.push(member);
    } else if (member.row.seat_up_next === true) ended.push(member);
    else if (isIn(running)) staying += 1;
    else if (isIn(over)) ended.push(member);
    else open.push(member);
  }
  const free = seats - staying - missing;
  // A member whose term is over stays while no winner needs the seat.
  if (ended.length + open.length <= free) {
    return { gone, lacksWinner: missing > 0 ? lastDay : null, undecided: false };
  }
  gone.push(...ended);
  const undecided = free > 0 && open.length > free;
  if (free <= 0) gone.push(...open);
  return { gone, lacksWinner: missing > 0 ? lastDay : null, undecided };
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
  const votesOf = (officeKey: string): readonly StartedVote[] => {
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
  const movedTo = movedSeats(input.offices, (officeKey) => votesOf(officeKey).map(seatWinOf));

  const people = new Map(input.people.map((person) => [person.source_key, person]));
  const sittingByOffice = new Map<string, Sitting[]>();
  for (const row of input.officeholders) {
    if (row.until !== null) continue;
    const person = people.get(row.person_key);
    const day = input.dayOf(row);
    if (person === undefined || day === null) continue;
    const list = sittingByOffice.get(row.office_key) ?? [];
    list.push({
      row,
      name: partsOf(person),
      day,
      url: row.field_meta['person']?.source_url ?? null,
    });
    sittingByOffice.set(row.office_key, list);
  }

  /** True when one list gives the person both seats: it counts the mayor among the members. */
  const oneListGivesBoth = (member: Sitting, other: string): boolean =>
    member.url !== null &&
    (sittingByOffice.get(other) ?? []).some(
      (row) => row.url === member.url && samePersonName(row.name, member.name),
    );

  const heldKeys = new Set<string>();
  const rows: LaterVoteRow[] = [];
  for (const [officeKey, everyone] of sittingByOffice) {
    const office = offices.get(officeKey);
    if (office === undefined) continue;

    const moved = everyone.filter((member) => {
      const win = movedTo(officeKey, null, member.name);
      // A term that is over says nothing of a member a list names today.
      if (win === null || !win.running) return false;
      const stated = member.day.statedDay;
      if (stated !== null && stated >= (win.startsOn ?? win.electionDate)) return false;
      return !oneListGivesBoth(member, win.officeKey);
    });
    const members = everyone.filter((member) => !moved.includes(member));

    const replaced = seatsKnown(office)
      ? replacedBy(input.state, office, members, votesOf(officeKey))
      : null;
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
      list_row: listRow.row.source_key,
      replaced: gone.map((member) => member.row.person_key),
      moved: moved.map((member) => member.row.person_key),
    });
  }

  const held = input.officeholders.filter((row) => heldKeys.has(row.source_key));
  return {
    officeholders:
      held.length === 0
        ? input.officeholders
        : input.officeholders.filter((row) => !heldKeys.has(row.source_key)),
    rows: rows.sort((a, b) => (a.office_key < b.office_key ? -1 : 1)),
    held,
    counts,
  };
}
