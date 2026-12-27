import { liveSeatFactsSql } from '@citizenrun/db';
import type { Db, SeatFactRow } from '@citizenrun/db';
import {
  BUnnamedSeatSchema,
  addressOf,
  isUnnamedSeatReason,
  judgeUnnamedSeats,
  nameKey,
} from '@citizenrun/shared';
import type {
  NicknamePairs,
  OfficeDetail,
  OfficeSummary,
  UnnamedSeatReason,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { nicknamePairsOf } from './incoming-winners.ts';

/** Why seats of the office have no name, each answer with its proof; null for no answer. */
export type UnnamedSeats = OfficeDetail['unnamedSeats'];

export type UnnamedSeatsInput = {
  /** `offices.unnamed_seats` as stored. */
  stored: unknown;
  office: Pick<OfficeSummary, 'seats' | 'seatsKnown' | 'endedOn'>;
  termYears: number | null;
  today: string;
  /** The holders the page lists. */
  holders: ReadonlyArray<{ person: { id: string } }>;
  /** What is on file of the seats now (loadSeatFacts). */
  facts: OfficeSeatFacts;
  /** The offices the answers name, by key; one that is gone is missing. */
  otherOffices: Readonly<Record<string, { slug: string; title: string }>> | null;
};

/** What is on file, with the short forms of the first names in it. */
export type OfficeSeatFacts = SeatFactRow & { nicknames?: NicknamePairs };

/** The holders, results and votes on file of an office with stored answers; none is read for any other. */
export async function loadSeatFacts(
  db: Db,
  input: { officeId: string; stored: unknown },
): Promise<OfficeSeatFacts> {
  const none: OfficeSeatFacts = { holders: [], results: [], votes: [] };
  if (!Array.isArray(input.stored) || input.stored.length === 0) {
    return none;
  }
  // index: officeholders_office, people_pkey; results_contest_key; elections_contest_key
  const rows = await db.execute<SeatFactRow>(
    sql`select ${liveSeatFactsSql(sql`${input.officeId}::uuid`)}`,
    'objects',
  );
  const facts = rows[0] ?? none;
  const winners = facts.results.flatMap((result) => result.winners);
  if (winners.length === 0) {
    return facts;
  }
  // A holder who was elected again is one person, also by a short form of the first name.
  const words = [...winners, ...facts.holders.map(({ name }) => name)].flatMap(
    (name) => nameKey(name, null)?.split(' ') ?? [],
  );
  return { ...facts, nicknames: await nicknamePairsOf(db, [...new Set(words)]) };
}

/**
 * The stored answers that still hold beside the holders the page lists and what is on file of the
 * office (judgeUnnamedSeats): a result can arrive long after the load that checked them.
 * An answer whose reason this build has no words for is left out. `onInvalid` hears once of answers
 * that do not parse. Nothing is said of an ended government's seats.
 */
export function unnamedSeatsOf(input: UnnamedSeatsInput, onInvalid: () => void): UnnamedSeats {
  const { stored, office, holders, facts } = input;
  if (!Array.isArray(stored) || office.endedOn !== null) {
    return null;
  }
  const listed = new Set(holders.map(({ person }) => person.id));
  const parsed = (stored as unknown[]).map((item) => BUnnamedSeatSchema.safeParse(item));
  if (parsed.some(({ success }) => !success)) {
    onInvalid();
  }
  const known = parsed.flatMap(({ data }) =>
    data !== undefined && isUnnamedSeatReason(data.reason)
      ? [{ ...data, reason: data.reason }]
      : [],
  );
  const verdicts = judgeUnnamedSeats(known, {
    ...facts,
    seats: office.seatsKnown ? office.seats : null,
    termYears: input.termYears,
    today: input.today,
    holders: facts.holders.map((holder) => ({
      ...holder,
      open: holder.open || listed.has(holder.personId ?? ''),
    })),
  });
  const answers = known.flatMap((item, at): NonNullable<UnnamedSeats> => {
    const verdict = verdicts[at];
    if (verdict?.is !== 'stands') {
      return [];
    }
    const { sourceUrl, sourceWithheld = false } = addressOf(item.source_url);
    const otherKey = item.other_office_key;
    return [
      {
        seatLabel: verdict.seatLabel,
        seats: item.seats,
        reason: item.reason,
        asOf: item.as_of,
        since: item.since,
        otherOffice: otherKey === null ? null : (input.otherOffices?.[otherKey] ?? null),
        sourceUrl,
        sourceWithheld: sourceWithheld || item.source_url === null,
        publisher: item.publisher ?? null,
        quote: item.quote,
        confidence: item.confidence,
        checkedAt: item.checked_at,
      },
    ];
  });
  return answers.length === 0 ? null : answers;
}

/** The reasons of a seat that may be one a source counts as vacant; the others say who has the seat. */
const MAY_BE_VACANT: ReadonlySet<string> = new Set<UnnamedSeatReason>([
  'vacant',
  'too_few_filed',
  'moved_to_other_office',
  'list_names_nobody',
  'tie',
]);

/** The seats the answers speak of: those that may be the vacant ones a source counts, and the others. */
export function answeredSeats(answers: UnnamedSeats): { vacant: number; other: number } {
  const seats = { vacant: 0, other: 0 };
  for (const answer of answers ?? []) {
    seats[MAY_BE_VACANT.has(answer.reason) ? 'vacant' : 'other'] += answer.seats;
  }
  return seats;
}
