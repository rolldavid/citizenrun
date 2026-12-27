import { liveSeatFactsSql } from '@citizenrun/db';
import type { Db, SeatFactRow } from '@citizenrun/db';
import {
  BUnnamedSeatSchema,
  addressOf,
  compareSeats,
  isUnnamedSeatReason,
  reasonStands,
} from '@citizenrun/shared';
import type { OfficeDetail, OfficeSummary, UnnamedSeatReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

/** Why seats of the office have no name, each answer with its proof; null for no answer. */
export type UnnamedSeats = OfficeDetail['unnamedSeats'];

export type UnnamedSeatsInput = {
  /** `offices.unnamed_seats` as stored. */
  stored: unknown;
  office: Pick<OfficeSummary, 'seats' | 'seatsKnown' | 'endedOn'>;
  termYears: number | null;
  today: string;
  /** The holders the page lists. */
  holders: ReadonlyArray<{ person: { id: string }; seatLabel: string | null }>;
  /** What is on file of the seats now (loadSeatFacts). */
  facts: SeatFactRow;
  /** The offices the answers name, by key; one that is gone is missing. */
  otherOffices: Readonly<Record<string, { slug: string; title: string }>> | null;
};

/** The holders, results and votes on file of an office with stored answers; none is read for any other. */
export async function loadSeatFacts(
  db: Db,
  input: { officeId: string; stored: unknown },
): Promise<SeatFactRow> {
  const none: SeatFactRow = { holders: [], results: [], votes: [] };
  if (!Array.isArray(input.stored) || input.stored.length === 0) {
    return none;
  }
  // index: officeholders_office, people_pkey; results_contest_key; elections_contest_key
  const rows = await db.execute<SeatFactRow>(
    sql`select ${liveSeatFactsSql(sql`${input.officeId}::uuid`)}`,
    'objects',
  );
  return rows[0] ?? none;
}

/**
 * The stored answers that still hold: they fit beside the holders the page lists, and nothing newer
 * than their proof is known of the seat, for a result can arrive long after the load that checked them.
 * An answer whose reason this build has no words for is left out. `onInvalid` hears once of answers
 * that do not parse. Nothing is said of an ended government's seats.
 */
export function unnamedSeatsOf(input: UnnamedSeatsInput, onInvalid: () => void): UnnamedSeats {
  const { stored, office, holders, facts } = input;
  if (!Array.isArray(stored) || office.endedOn !== null) {
    return null;
  }
  const known = {
    ...facts,
    oneSeat: office.seatsKnown && office.seats === 1,
    termYears: input.termYears,
    today: input.today,
  };
  let room = office.seatsKnown
    ? office.seats - new Set(holders.map(({ person }) => person.id)).size
    : Number.POSITIVE_INFINITY;
  const labels = holders.map((holder) => holder.seatLabel);
  const answers: NonNullable<UnnamedSeats> = [];
  let invalid = false;
  for (const item of stored as unknown[]) {
    const parsed = BUnnamedSeatSchema.safeParse(item);
    if (!parsed.success) {
      invalid = true;
      continue;
    }
    const { seat_label: seatLabel, seats, reason, other_office_key: otherKey } = parsed.data;
    if (
      !isUnnamedSeatReason(reason) ||
      seats > room ||
      holders.some((holder) => compareSeats(seatLabel, holder.seatLabel, labels) === 'same') ||
      !reasonStands(parsed.data, known)
    ) {
      continue;
    }
    room -= seats;
    const { sourceUrl, sourceWithheld = false } = addressOf(parsed.data.source_url);
    answers.push({
      seatLabel,
      seats,
      reason,
      asOf: parsed.data.as_of,
      since: parsed.data.since,
      otherOffice: otherKey === null ? null : (input.otherOffices?.[otherKey] ?? null),
      sourceUrl,
      sourceWithheld: sourceWithheld || parsed.data.source_url === null,
      publisher: parsed.data.publisher ?? null,
      quote: parsed.data.quote,
      confidence: parsed.data.confidence,
      checkedAt: parsed.data.checked_at,
    });
  }
  if (invalid) {
    onInvalid();
  }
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
