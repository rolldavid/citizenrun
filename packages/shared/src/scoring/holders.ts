/** One officeholder of an office as scoring reads it (officeholders). */
export type ScoringHolder = {
  personId: string;
  since: string | null;
  until: string | null;
  seatUpNext: boolean | null;
  termLimited: boolean | null;
  notRunning: boolean | null;
  cashOnHandCents: number | null;
  cashAsOf: string | null;
  cashSourceUrl: string | null;
};

/** A current holder whose seat is filled at the next election. */
export type HolderUpNext = ScoringHolder;

/** Current holders (until null) of the seats filled at the next election: every one of a single-seat office, else those with seatUpNext true; a null body size with one seat counts as single, unless the number of seats is not known (`seatsKnown` false, D-1111). */
export function holdersUpNext(
  holders: readonly ScoringHolder[],
  seats: number,
  bodySize: number | null,
  seatsKnown: boolean,
): HolderUpNext[] {
  const current = holders.filter((h) => h.until === null);
  // A single seat is always filled at its next election (L-holders-up-next).
  if (seatsKnown && seats === 1 && (bodySize === null || bodySize === 1)) {
    return current;
  }
  return current.filter((h) => h.seatUpNext === true);
}
