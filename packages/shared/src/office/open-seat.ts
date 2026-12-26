import type { OfficeSummary } from '../schemas/civic.ts';

// The meaning of an open seat, in one place for every reader (L-office-summary step 8). The database
// says the same in one expression, which a test holds to this.

/** Why the seat up next is known to be open. */
export type OpenSeatReason = NonNullable<OfficeSummary['openSeat']>;

/** What is known of an office's seats. */
export type OpenSeatOffice = {
  seats: number;
  seatsKnown: boolean;
  bodySize: number | null;
  vacantSeatsUpNext: number | null;
  /** The last day of the office's government; null while it has none. */
  endedOn: string | null;
};

/** What is known of someone who holds, or held, a seat of the office. */
export type OpenSeatHolder = {
  until: string | null;
  /** The last day of their term, where it ended by law with no successor on file. */
  termEndedOn: string | null;
  seatUpNext: boolean | null;
  termLimited: boolean | null;
  notRunning: boolean | null;
};

/** Whether what is known of the holder speaks for the seat up next: they hold it, in their term. */
export function holdsSeatUpNext(
  office: OpenSeatOffice,
  holder: OpenSeatHolder,
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string,
): boolean {
  const single =
    office.seatsKnown && office.seats === 1 && (office.bodySize === null || office.bodySize === 1);
  return (
    holder.until === null &&
    (holder.termEndedOn === null || holder.termEndedOn >= today) &&
    (single || holder.seatUpNext === true)
  );
}

/**
 * Why the seat up next is open on `today`: it is vacant, else its holder has reached the term limit,
 * else its holder is known not to run. Null where nothing says so, which is never "not open": it is
 * not known. A government that ended has no seat to call open.
 */
export function openSeatOf(
  office: OpenSeatOffice,
  holders: readonly OpenSeatHolder[],
  today: string,
): OpenSeatReason | null {
  if (office.endedOn !== null && office.endedOn <= today) return null;
  if (office.vacantSeatsUpNext !== null && office.vacantSeatsUpNext >= 1) return 'vacant';
  const upNext = holders.filter((holder) => holdsSeatUpNext(office, holder, today));
  if (upNext.some((holder) => holder.termLimited === true)) return 'term_limited';
  return upNext.some((holder) => holder.notRunning === true) ? 'not_running' : null;
}
