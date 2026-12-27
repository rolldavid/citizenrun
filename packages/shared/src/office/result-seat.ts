/** What a seat of a board is called where the name says a part of it. */
export type ResultSeatKind = 'ward' | 'district' | 'seat' | 'position' | 'place' | 'post';

export type ResultSeat = {
  /** The part of the board, with its number or letter; `at_large` for a seat of the whole place. */
  part: { kind: ResultSeatKind; label: string } | 'at_large' | null;
  /** The seat was filled for the rest of a term only. */
  shortTerm: boolean;
};

const SEAT =
  /^(?:(?:(ward|district|seat|position|place|post)-0*([1-9][0-9]*[a-z]?|[a-z])|(at-large))(-short-term)?|(short-term))$/u;

/**
 * What a result's stored seat name (`ward-1`, `seat-b`, `short-term`) says, for the page to put in
 * words. Null for a name that is not known: it is shown as nothing, never as it is stored.
 */
export function resultSeatOf(seat: string | null): ResultSeat | null {
  const found = SEAT.exec(seat ?? '');
  if (found === null) {
    return null;
  }
  const [, kind, label, atLarge, cutShort, alone] = found;
  const shortTerm = cutShort !== undefined || alone !== undefined;
  if (kind !== undefined && label !== undefined) {
    return { part: { kind: kind as ResultSeatKind, label: label.toUpperCase() }, shortTerm };
  }
  return { part: atLarge === undefined ? null : 'at_large', shortTerm };
}
