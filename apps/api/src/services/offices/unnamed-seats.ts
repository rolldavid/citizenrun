import { BUnnamedSeatSchema, addressOf, isUnnamedSeatReason } from '@citizenrun/shared';
import type { OfficeDetail, OfficeSummary } from '@citizenrun/shared';

/** Why seats of the office have no name, each answer with its proof; null for no answer. */
export type UnnamedSeats = OfficeDetail['unnamedSeats'];

export type UnnamedSeatsInput = {
  /** `offices.unnamed_seats` as stored. */
  stored: unknown;
  office: Pick<OfficeSummary, 'seats' | 'seatsKnown' | 'endedOn'>;
  /** The holders the page lists. */
  holders: ReadonlyArray<{ person: { id: string }; seatLabel: string | null }>;
  /** The offices the answers name, by key; one that is gone is missing. */
  otherOffices: Readonly<Record<string, { slug: string; title: string }>> | null;
};

/**
 * The stored answers that still hold beside the holders the page lists: somebody may have taken the
 * seat since the load that checked them. An answer whose reason this build has no words for is left out.
 * `onInvalid` hears once of answers that do not parse. Nothing is said of an ended government's seats.
 */
export function unnamedSeatsOf(input: UnnamedSeatsInput, onInvalid: () => void): UnnamedSeats {
  const { stored, office, holders } = input;
  if (!Array.isArray(stored) || office.endedOn !== null) {
    return null;
  }
  const labels = new Set(holders.map(({ seatLabel }) => seatLabel));
  let room = office.seatsKnown
    ? office.seats - new Set(holders.map(({ person }) => person.id)).size
    : Number.POSITIVE_INFINITY;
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
      (seatLabel !== null && labels.has(seatLabel))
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
      sourceWithheld,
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

/** The seats the answers speak of: the vacant ones, which a source may also count alone, and the others. */
export function answeredSeats(answers: UnnamedSeats): { vacant: number; other: number } {
  const seats = { vacant: 0, other: 0 };
  for (const answer of answers ?? []) {
    seats[answer.reason === 'vacant' ? 'vacant' : 'other'] += answer.seats;
  }
  return seats;
}
