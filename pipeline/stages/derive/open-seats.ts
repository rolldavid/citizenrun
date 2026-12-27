// The winners of a vote that is later than a board's list take the seats the list leaves open,
// beside the members it keeps. Pure.
import type { BOfficeholder } from '@citizenrun/shared';
import type { LaterVoteRow } from '../local/later-vote.ts';
import { deriveHolders } from './holders.ts';
import type { HoldersInput, HoldersOutput } from './holders.ts';
import { namedAmong, nameParts } from './moved-seats.ts';
import { bump, byteOrder, isCurrentHolder } from './output.ts';

/**
 * `deriveHolders`, and then the open seats of the boards stage 9b found an older list for. Only
 * the winners of the last vote are added: the list is newer than the votes before it. The proof of
 * each names, after the result, the row of the list it was compared with, and by that the bundle
 * knows a winner who sits beside sourced members. Winners who do not all fit are not added.
 */
export function deriveHoldersWithOpenSeats(
  input: HoldersInput,
  laterVotes: readonly LaterVoteRow[],
): HoldersOutput {
  const first = deriveHolders(input);
  const named = new Set(first.officeholders.map((row) => row.office_key));
  const sittingByOffice = new Map<string, BOfficeholder[]>();
  for (const row of input.holders) {
    if (!isCurrentHolder(row, input.today)) continue;
    const list = sittingByOffice.get(row.office_key) ?? [];
    list.push(row);
    sittingByOffice.set(row.office_key, list);
  }
  const boards = new Map(
    laterVotes.flatMap((row) =>
      row.election_date !== null &&
      !named.has(row.office_key) &&
      sittingByOffice.has(row.office_key)
        ? [[row.office_key, { votedOn: row.election_date, listRow: row.list_row }] as const]
        : [],
    ),
  );
  if (boards.size === 0) return first;

  const alone = deriveHolders({
    ...input,
    offices: input.offices.filter((office) => boards.has(office.slug)),
    holders: input.holders.filter((row) => !boards.has(row.office_key)),
  });
  const seats = new Map(input.offices.map((office) => [office.slug, office.seats]));
  const votedOn = new Map(input.results.map((row) => [row.source_key, row.election_date]));
  const wonBy = new Map(alone.people.map((person) => [person.source_key, person]));
  const counts = { ...first.counts };
  const added: BOfficeholder[] = [];
  for (const [officeKey, { votedOn: day, listRow }] of boards) {
    const sitting = sittingByOffice.get(officeKey) ?? [];
    const sittingNames = sitting.flatMap((row) => {
      const person = input.people.get(row.person_key);
      return person === undefined ? [] : [nameParts(person.name)];
    });
    const won = alone.officeholders.flatMap((row) => {
      const person = wonBy.get(row.person_key);
      const resultKey = row.field_meta['person']?.derived?.inputs[0];
      return row.office_key === officeKey &&
        person !== undefined &&
        resultKey !== undefined &&
        votedOn.get(resultKey) === day
        ? [{ row, name: nameParts(person.name) }]
        : [];
    });
    const names = won.map((winner) => winner.name);
    const fresh = won.filter((winner) => !namedAmong(winner.name, names, sittingNames));
    if (fresh.length === 0) continue;
    if (sitting.length + fresh.length > (seats.get(officeKey) ?? 1)) {
      bump(counts, 'open_seats_too_few', fresh.length);
      continue;
    }
    for (const { row } of fresh) {
      const proof = row.field_meta['person'];
      if (proof?.derived === undefined) continue;
      const [resultKey = listRow] = proof.derived.inputs;
      added.push({
        ...row,
        field_meta: {
          ...row.field_meta,
          person: { ...proof, derived: { ...proof.derived, inputs: [resultKey, listRow] } },
        },
      });
    }
    bump(counts, 'open_seats_filled', fresh.length);
  }
  if (added.length === 0) return { ...first, counts };

  const people = new Set(added.map((row) => row.person_key));
  const byKey = (a: { source_key: string }, b: { source_key: string }): number =>
    byteOrder(a.source_key, b.source_key);
  return {
    ...first,
    counts,
    people: [...first.people, ...alone.people.filter((row) => people.has(row.source_key))].sort(
      byKey,
    ),
    aliases: [...first.aliases, ...alone.aliases.filter((row) => people.has(row.person_key))].sort(
      byKey,
    ),
    officeholders: [...first.officeholders, ...added].sort(byKey),
  };
}

/** The row of an older list a derived holder's proof names, or null for any other holder. */
export function listRowOf(row: BOfficeholder): string | null {
  const mark = row.field_meta['person']?.derived;
  return mark?.rule === 'result_winner' ? (mark.inputs[1] ?? null) : null;
}
