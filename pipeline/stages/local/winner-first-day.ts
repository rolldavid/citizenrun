// When a list of the new term opens and names the winner the app already shows from the vote, the
// person stays the same one: the row keeps the person's key and the cited first day of the term.
// Pure.
import type { BOffice, BOfficeholder, BPerson, FieldMetaRow, NameParts } from '@citizenrun/shared';
import { winnerQuote } from '../derive/holders.ts';
import type { StartedVote } from '../derive/holders.ts';
import { namedAmong, nameParts, samePersonName, sameSuffix } from '../derive/moved-seats.ts';
import { lastVoteOfSeat, partsOf } from './later-vote.ts';
import type { ListDay } from './later-vote.ts';

/** Current holders and their people, as one stage wrote them in the run before. */
export type ShownBefore = {
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
};

export type WinnerFirstDayInput = {
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  readonly offices: readonly BOffice[];
  /** The certified votes of an office whose winners have taken their seats, newest first. */
  readonly votesOf: (officeKey: string) => readonly StartedVote[];
  readonly daysOf: (holder: BOfficeholder) => readonly ListDay[];
  /** The holders this stage took from lists in the run before. */
  readonly listed: ShownBefore;
  /** The holders stage 10 took from votes in the run before. */
  readonly voted: ShownBefore;
  /** When the results were read, for a result without a day of its own. */
  readonly checkedAt: string;
};

export type WinnerFirstDayOutput = {
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  /** The key each renamed person has now, by the key the list gave. */
  readonly newKeys: ReadonlyMap<string, string>;
  readonly counts: Readonly<Record<string, number>>;
};

type Shown = { readonly row: BOfficeholder; readonly person: BPerson; readonly name: NameParts };

function shownByOffice({ officeholders, people }: ShownBefore): Map<string, Shown[]> {
  const byKey = new Map(people.map((person) => [person.source_key, person]));
  const offices = new Map<string, Shown[]>();
  for (const row of officeholders) {
    const person = byKey.get(row.person_key);
    if (row.until !== null || person === undefined) continue;
    const list = offices.get(row.office_key) ?? [];
    list.push({ row, person, name: partsOf(person) });
    offices.set(row.office_key, list);
  }
  return offices;
}

const isInitial = (name: NameParts): boolean =>
  name.first === null || name.first.replace(/[^\p{L}]/gu, '').length < 2;

/** One person under two names: an equal name or a known nickname, and no conflict. */
function sameName(a: NameParts, b: NameParts): boolean {
  if (samePersonName(a, b)) return true;
  return !isInitial(a) && !isInitial(b) && namedAmong(a, [a], [b]);
}

/** Whether the vote elected this name: it is one winner's, and closer to no name that lost. */
function elected(vote: StartedVote, name: NameParts): boolean {
  const won = vote.winners.map((winner) => nameParts(winner.name));
  const winners = won.filter((winner) => sameName(name, winner));
  const [winner] = winners;
  if (winner === undefined || winners.length > 1) return false;
  return (
    sameSuffix(name, winner) ||
    !vote.others.some((other) => {
      const lost = nameParts(other.name);
      return sameName(name, lost) && sameSuffix(name, lost);
    })
  );
}

/** The proof of a cited first day, as stage 10 writes it for a winner; null without a source. */
function firstDayProof(vote: StartedVote, name: NameParts, checkedAt: string): FieldMetaRow | null {
  const winner = vote.winners.find((candidate) => sameName(name, nameParts(candidate.name)));
  if (winner === undefined || vote.result.source_url === null) return null;
  return {
    source_url: vote.result.source_url,
    quote: winnerQuote(winner),
    confidence: 'low',
    checked_at: vote.result.checked_at ?? checkedAt,
    derived: { rule: 'result_winner', inputs: [vote.result.source_key] },
  };
}

/**
 * Keeps a winner the same holder when a list begins to name them.
 *
 * The cited first day goes to a row without one, when the vote elected that person and either the
 * run before showed them with that day, or it showed other people on the office and the list named
 * them in the new term. Who was on the office before without a first day was there before the vote,
 * and gets none. The key goes to a person the run before showed from the vote alone.
 */
export function keepWinnerFirstDays(input: WinnerFirstDayInput): WinnerFirstDayOutput {
  const counts: Record<string, number> = {};
  const bump = (name: string): void => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const listed = shownByOffice(input.listed);
  const voted = shownByOffice(input.voted);
  const people = new Map(input.people.map((person) => [person.source_key, person]));
  const rowsOfPerson = new Map<string, number>();
  const namesByOffice = new Map<string, NameParts[]>();
  for (const row of input.officeholders) {
    rowsOfPerson.set(row.person_key, (rowsOfPerson.get(row.person_key) ?? 0) + 1);
    const person = people.get(row.person_key);
    if (row.until !== null || person === undefined) continue;
    const names = namesByOffice.get(row.office_key) ?? [];
    names.push(partsOf(person));
    namesByOffice.set(row.office_key, names);
  }
  /** The one of `side` with this name, when nobody else on the office can be meant. */
  const find = (office: string, name: NameParts, side: readonly Shown[]): Shown | undefined => {
    const found = side.filter((shown) => sameName(name, shown.name));
    const [shown] = found;
    if (shown === undefined || found.length > 1) return undefined;
    const alike = (namesByOffice.get(office) ?? []).filter((other) => sameName(other, shown.name));
    return alike.length === 1 ? shown : undefined;
  };

  const newKeys = new Map<string, Shown>();
  const officeholders = input.officeholders.map((row) => {
    const person = people.get(row.person_key);
    const office = offices.get(row.office_key);
    if (row.until !== null || person === undefined || office === undefined) return row;
    const name = partsOf(person);
    const onList = listed.get(row.office_key) ?? [];
    const onVote = voted.get(row.office_key) ?? [];
    if (onList.length + onVote.length === 0) return row;
    const before = find(row.office_key, name, onList);
    const shown = before ?? find(row.office_key, name, onVote);

    let next = row;
    if (
      shown !== undefined &&
      row.person_key.startsWith('roster:') &&
      shown.person.source_key.startsWith('result:') &&
      !people.has(shown.person.source_key) &&
      rowsOfPerson.get(row.person_key) === 1
    ) {
      const key = shown.person.source_key;
      newKeys.set(row.person_key, shown);
      next = {
        ...next,
        person_key: key,
        source_key: `${row.office_key}|${key}|${row.since ?? ''}`,
      };
      bump('winner_key_kept');
    }
    if (row.since !== null) return next;

    const votes = input.votesOf(row.office_key);
    const last = office.seats === 1 ? lastVoteOfSeat(votes) : undefined;
    const wins = votes.filter((vote) => elected(vote, name));
    const cited = wins.filter(
      (vote) =>
        vote.startsOn !== null && vote.term === 'running' && (office.seats > 1 || vote === last),
    );
    const isNew = (vote: StartedVote): boolean =>
      wins.length === 1 &&
      input
        .daysOf(row)
        .some(({ day, kind }) => kind !== 'read' && vote.startsOn !== null && day >= vote.startsOn);
    const alike = [...onList, ...onVote].some((other) => sameName(name, other.name));
    const vote = cited.find((win) =>
      shown === undefined ? !alike && isNew(win) : win.startsOn === shown.row.since,
    );
    const proof = vote === undefined ? null : firstDayProof(vote, name, input.checkedAt);
    if (vote === undefined || proof === null) return next;
    bump('winner_first_day_kept');
    return {
      ...next,
      since: vote.startsOn,
      field_meta: { ...next.field_meta, since: proof },
    };
  });
  if (Object.keys(counts).length === 0) {
    return {
      officeholders: input.officeholders,
      people: input.people,
      newKeys: new Map(),
      counts,
    };
  }
  return {
    officeholders,
    people: input.people.map((person) => {
      const shown = newKeys.get(person.source_key);
      if (shown === undefined) return person;
      const { source_key: key, slug } = shown.person;
      return { ...person, source_key: key, slug, origin: { ...person.origin, key } };
    }),
    newKeys: new Map([...newKeys].map(([key, shown]) => [key, shown.person.source_key])),
    counts,
  };
}
